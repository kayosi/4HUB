import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { EMOTIONS, KIND_LABEL, shortDate, today, type Emotion, type Entry, type EntryKind, type Trade } from '../../lib/journal';
import { Alert, Badge, Button, ButtonLink, Card, Field, Spinner } from '../../components/ui';
import { EmptyState, ErrorState, NotFoundState } from '../../components/ui/states';

export function Entries() {
  const [p, setP] = useSearchParams();
  const kind = p.get('kind') ?? '';
  const s = useAsync(() => api<{ entries: Entry[]; total: number }>(`/journal/entries?limit=50${kind ? `&kind=${kind}` : ''}`), kind);
  return (
    <div className="stack">
      <div className="row row-between">
        <div className="field" style={{ minWidth: 200 }}>
          <label htmlFor="kind">Show</label>
          <select id="kind" className="input" value={kind} onChange={(e) => setP(e.target.value ? { kind: e.target.value } : {}, { replace: true })}>
            <option value="">All entries</option>
            {(Object.keys(KIND_LABEL) as EntryKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </div>
        <ButtonLink to="/journal/entries/new" variant="cta">Write Journal Entry</ButtonLink>
      </div>
      {s.status === 'loading' && <Spinner label="Loading entries" />}
      {s.status === 'error' && <ErrorState message={s.error.message} onRetry={s.reload} />}
      {s.status === 'ready' && (s.data.entries.length === 0
        ? <Card><EmptyState title="No entries yet" message="Write down what you planned, how it went and what you would change. Short is fine." action={<ButtonLink to="/journal/entries/new" variant="cta">Write Journal Entry</ButtonLink>} /></Card>
        : <ul className="stack plain-list" aria-label="Journal entries">
            {s.data.entries.map((e) => (
              <li key={e.id}>
                <Card>
                  <div className="row row-between"><Link to={`/journal/entries/${e.id}`}><strong>{e.title || KIND_LABEL[e.kind]}</strong></Link><Badge>{KIND_LABEL[e.kind]}</Badge></div>
                  <p className="muted small" style={{ margin: '4px 0' }}>{e.periodStart ? `${shortDate(`${e.periodStart}T00:00:00`)}${e.periodEnd ? ` to ${shortDate(`${e.periodEnd}T00:00:00`)}` : ''}` : shortDate(e.createdAt)}{e.strategy ? ` · ${e.strategy}` : ''}</p>
                  <p className="clamp" style={{ margin: 0 }}>{e.notes || e.lessons || e.reason || e.wentWell}</p>
                </Card>
              </li>
            ))}
          </ul>)}
    </div>
  );
}

const message = (e: unknown) => (e instanceof ApiError && e.details ? Object.values(e.details).join(' · ') : e instanceof Error ? e.message : 'Something went wrong');

function Area({ id, label, name, value, max = 2000, hint }: { id: string; label: string; name: string; value: string; max?: number; hint?: string }) {
  return <div className="field"><label htmlFor={id}>{label}</label><textarea id={id} name={name} className="input" defaultValue={value} maxLength={max} />{hint && <span className="field-hint">{hint}</span>}</div>;
}
function EmotionSelect({ id, label, name, value }: { id: string; label: string; name: string; value: Emotion | null }) {
  return (
    <div className="field"><label htmlFor={id}>{label}</label>
      <select id={id} name={name} className="input" defaultValue={value ?? ''}><option value="">Not recorded</option>{EMOTIONS.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}</select>
    </div>
  );
}

/** Create (no id) or edit (id) one journal entry. A trade entry is chosen from the member's own imported trades. */
export function EntryEditor() {
  const { id } = useParams();
  const [q] = useSearchParams();
  const s = useAsync(() => (id ? api<{ entry: Entry }>(`/journal/entries/${id}`) : Promise.resolve(null)), id ?? 'new');
  if (id && s.status === 'loading') return <Spinner label="Loading entry" />;
  if (id && s.status === 'error') return s.error instanceof ApiError && s.error.status === 404 ? <NotFoundState /> : <ErrorState message={s.error.message} onRetry={s.reload} />;
  const entry = s.status === 'ready' ? s.data?.entry : undefined;
  return <EntryForm key={id ?? 'new'} entry={entry} presetTrade={q.get('tradeId')} presetDay={q.get('day')} />;
}

const PROMPTS = {
  'Pre-market plan': 'Market outlook:\nInstruments I am watching:\nSetups I am waiting for:\nRisk limit today:\nI will not trade if:',
  'Post-market review': 'What went well:\nTrades that followed my plan:\nRules I broke:\nDid I overtrade?\nEmotions that affected me:\nOne lesson:',
};

function EntryForm({ entry, presetTrade, presetDay }: { entry?: Entry; presetTrade: string | null; presetDay: string | null }) {
  const nav = useNavigate();
  const [kind, setKind] = useState<EntryKind>(entry?.kind ?? (presetTrade ? 'trade' : presetDay ? 'day' : 'general'));
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const trades = useAsync(() => (kind === 'trade' && !entry ? api<{ trades: Trade[] }>('/journal/trades?limit=100') : Promise.resolve(null)), `${kind}-${entry?.id ?? 'new'}`);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const g = (k: string) => String(f.get(k) ?? '').trim();
    const text = { title: g('title'), strategy: g('strategy'), reason: g('reason'), emotionBefore: g('emotionBefore') || null, emotionAfter: g('emotionAfter') || null,
      wentWell: g('wentWell'), wentWrong: g('wentWrong'), lessons: g('lessons'), improve: g('improve'), notes: g('notes') };
    setBusy(true); setErr(undefined);
    try {
      if (entry) await api(`/journal/entries/${entry.id}`, { method: 'PATCH', body: { ...text, ...(kind === 'day' || kind === 'week' ? { periodStart: g('periodStart') || null, periodEnd: kind === 'week' ? g('periodEnd') || null : null } : {}) } });
      else await api('/journal/entries', { method: 'POST', body: { kind, ...text, tradeId: kind === 'trade' ? g('tradeId') || null : null, periodStart: kind === 'day' || kind === 'week' ? g('periodStart') || null : null, periodEnd: kind === 'week' ? g('periodEnd') || null : null } });
      nav('/journal/entries', { replace: true });
    } catch (x) { setErr(message(x)); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try { await api(`/journal/entries/${entry!.id}`, { method: 'DELETE' }); nav('/journal/entries', { replace: true }); }
    catch (x) { setErr(message(x)); setBusy(false); }
  };
  return (
    <Card title={entry ? 'Edit journal entry' : 'New journal entry'}>
      <form className="stack" onSubmit={submit} noValidate>
        {err && <Alert>{err}</Alert>}
        <div className="form-grid">
          <div className="field">
            <label htmlFor="e-kind">This entry is about</label>
            <select id="e-kind" className="input" value={kind} disabled={!!entry} onChange={(e) => setKind(e.target.value as EntryKind)}>
              {(Object.keys(KIND_LABEL) as EntryKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          </div>
          {(kind === 'day' || kind === 'week') && <Field label={kind === 'day' ? 'Day' : 'First day'} name="periodStart" type="date" defaultValue={entry?.periodStart ?? presetDay ?? today()} />}
          {kind === 'week' && <Field label="Last day" name="periodEnd" type="date" defaultValue={entry?.periodEnd ?? today()} />}
        </div>
        {kind === 'trade' && !entry && (
          <div className="field">
            <label htmlFor="e-trade">Trade</label>
            {trades.status === 'ready' && trades.data && trades.data.trades.length === 0
              ? <p className="muted" id="e-trade">There are no imported trades yet, so a trade entry cannot be written. Choose “Trading day” or “General reflection” instead.</p>
              : <select id="e-trade" name="tradeId" className="input" defaultValue={presetTrade ?? ''}><option value="">Choose a trade</option>
                  {trades.status === 'ready' && trades.data?.trades.map((t) => <option key={t.id} value={t.id}>{t.symbol} {t.direction} · {new Date(t.openedAt).toLocaleDateString()}</option>)}</select>}
          </div>
        )}
        <div className="row" role="group" aria-label="Note templates">
          {Object.entries(PROMPTS).map(([name, body]) => (
            <Button key={name} type="button" variant="secondary" small onClick={(e) => {
              const notes = e.currentTarget.form!.elements.namedItem('notes') as HTMLTextAreaElement;
              notes.value = notes.value.trim() ? `${notes.value.trim()}\n\n${body}` : body; // never overwrites what is written
              notes.focus();
            }}>{name}</Button>
          ))}
        </div>
        <Field label="Title (optional)" name="title" maxLength={120} defaultValue={entry?.title} />
        <Field label="Strategy used" name="strategy" maxLength={120} defaultValue={entry?.strategy} placeholder="e.g. Breakout, supply and demand" />
        <Area id="e-reason" label="Why did you take it (or what was your plan)?" name="reason" value={entry?.reason ?? ''} />
        <div className="form-grid">
          <EmotionSelect id="e-eb" label="How did you feel before?" name="emotionBefore" value={entry?.emotionBefore ?? null} />
          <EmotionSelect id="e-ea" label="How did you feel after?" name="emotionAfter" value={entry?.emotionAfter ?? null} />
        </div>
        <Area id="e-well" label="What went well" name="wentWell" value={entry?.wentWell ?? ''} />
        <Area id="e-wrong" label="What went wrong" name="wentWrong" value={entry?.wentWrong ?? ''} />
        <Area id="e-less" label="Lessons learned" name="lessons" value={entry?.lessons ?? ''} />
        <Area id="e-impr" label="What to improve next time" name="improve" value={entry?.improve ?? ''} />
        <Area id="e-notes" label="Other notes" name="notes" value={entry?.notes ?? ''} max={5000} hint="Private to you." />
        <div className="row">
          <Button type="submit" variant="cta" loading={busy}>{entry ? 'Save changes' : 'Save entry'}</Button>
          <ButtonLink to="/journal/entries" variant="ghost">Cancel</ButtonLink>
          {entry && (confirm
            ? <><Button type="button" variant="secondary" onClick={remove} disabled={busy}>Confirm delete</Button><Button type="button" variant="ghost" onClick={() => setConfirm(false)}>Keep it</Button></>
            : <Button type="button" variant="ghost" onClick={() => setConfirm(true)}>Delete</Button>)}
        </div>
      </form>
    </Card>
  );
}
