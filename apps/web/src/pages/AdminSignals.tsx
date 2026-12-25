import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { RESULT_LABEL, RESULT_ORDER, type Detail, type FullSignal, type Result, type UpdateEntry } from '../lib/signals';
import { Alert, Button, Card, Field, Spinner } from '../components/ui';
import { ErrorState, NotFoundState } from '../components/ui/states';
import { SignalForm, type SignalDraft } from '../components/signals/SignalForm';
import { Timeline } from '../components/signals/parts';

const apiMessage = (e: unknown) => {
  if (e instanceof ApiError) return e.details ? Object.values(e.details).join(' · ') : e.message;
  return e instanceof Error ? e.message : 'Something went wrong';
};

async function uploadFiles(id: string, files: File[]) {
  const fd = new FormData();
  files.forEach((f) => fd.append('files', f));
  return api<Detail>(`/admin/signals/${id}/images`, { method: 'POST', body: fd });
}

export function AdminSignalNew() {
  const nav = useNavigate();
  // One request carries the signal and its chart image(s): the server refuses a publish without an image, and nothing is half-created.
  const publish = async (draft: SignalDraft, _note: string, files: File[]) => {
    const fd = new FormData();
    fd.append('data', JSON.stringify(draft));
    files.forEach((f) => fd.append('image', f));
    // Errors are left as they are: the form shows the message and marks the fields, and keeps everything typed.
    const id = (await api<Detail>('/admin/signals', { method: 'POST', body: fd })).signal.id;
    nav(`/signals/${id}`, { replace: true });
  };
  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <div className="page-head"><h1>New signal</h1><p className="muted">Paste a chart, fill the levels, publish.</p></div>
      <SignalForm submitLabel="Publish signal" allowFiles onSubmit={publish} />
    </div>
  );
}

export function AdminSignalEdit() {
  const { id = '' } = useParams();
  const s = useAsync(() => api<Detail>(`/signals/${id}`), id);
  if (s.status === 'loading') return <Spinner />;
  if (s.status === 'error') return s.error instanceof ApiError && s.error.status === 404 ? <NotFoundState /> : <ErrorState message={s.error.message} onRetry={s.reload} />;
  const sig = s.data.signal;
  if (sig.locked) return <ErrorState message="Unable to load this signal." />;
  return <EditView key={id} initial={sig} updates={s.data.updates ?? []} />;
}

function EditView({ initial, updates: initialUpdates }: { initial: FullSignal; updates: UpdateEntry[] }) {
  const loc = useLocation();
  const [signal, setSignal] = useState(initial);
  const [updates, setUpdates] = useState(initialUpdates);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | undefined>(
    (loc.state as { notice?: string } | null)?.notice ? { kind: 'error', text: (loc.state as { notice: string }).notice } : undefined,
  );
  const closed = signal.status === 'closed';
  const apply = (d: Detail, text: string) => {
    if (!d.signal.locked) setSignal(d.signal);
    setUpdates(d.updates ?? []);
    setMsg({ kind: 'success', text });
  };
  const run = async (fn: () => Promise<Detail>, ok: string) => {
    try { apply(await fn(), ok); } catch (e) { setMsg({ kind: 'error', text: apiMessage(e) }); }
  };

  const save = async (d: SignalDraft, note: string) => {
    const before: Record<string, unknown> = {
      asset: signal.asset, direction: signal.direction, timeframe: signal.timeframe, entry: signal.entry, stopLoss: signal.stopLoss,
      takeProfit1: signal.takeProfits[0], takeProfit2: signal.takeProfits[1] ?? null, takeProfit3: signal.takeProfits[2] ?? null,
      riskLevel: signal.riskLevel, analysis: signal.analysis, visibility: signal.visibility,
    };
    const changed = Object.fromEntries(Object.entries(d).filter(([k, v]) => k !== 'teaser' && before[k] !== v));
    if (d.visibility === 'premium' && d.teaser) changed.teaser = d.teaser;
    if (note) changed.note = note;
    if (Object.keys(changed).length === 0) throw new Error('Nothing changed');
    apply(await api<Detail>(`/admin/signals/${signal.id}`, { method: 'PATCH', body: changed }), 'Signal updated.');
  };

  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <div className="page-head">
        <h1>{signal.asset} · {closed ? 'closed' : 'update'}</h1>
        <p><Link to={`/signals/${signal.id}`}>← View signal</Link></p>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      {!closed && (
        <Card title="Quick actions">
          {signal.entryReachedAt && <p className="muted small" role="status">Entry reached {new Date(signal.entryReachedAt).toLocaleString()}</p>}
          <div className="actions">
            {!signal.entryReachedAt && <Button variant="secondary" small onClick={() => run(() => api<Detail>(`/admin/signals/${signal.id}/entry-reached`, { method: 'POST', body: {} }), 'Entry recorded.')}>Entry reached</Button>}
            <Button variant="secondary" small onClick={() => run(() => api<Detail>(`/admin/signals/${signal.id}`, { method: 'PATCH', body: { stopLoss: signal.entry } }), 'Stop loss moved to breakeven.')}>Move SL to breakeven</Button>
          </div>
          <PostNote onPost={(message) => run(() => api<Detail>(`/admin/signals/${signal.id}/updates`, { method: 'POST', body: { message } }), 'Update posted.')} />
        </Card>
      )}

      {!closed && (<Card title="Edit details"><SignalForm initial={signal} submitLabel="Save changes" onSubmit={save} /></Card>)}

      {!closed && <OutcomeForm signal={signal} title="Close signal & record result" submitLabel="Close signal" extra={{ key: 'note', label: 'Note (optional)', required: false }}
        onSubmit={(body) => run(() => api<Detail>(`/admin/signals/${signal.id}/close`, { method: 'POST', body }), 'Signal closed.')} />}
      {closed && signal.result && <OutcomeForm signal={signal} title="Correct recorded outcome" submitLabel="Save correction" extra={{ key: 'reason', label: 'Reason for the correction (required)', required: true }}
        intro="Use this only to fix a mistake. The correction, with your reason, is added to the signal's public history and is counted in the track record as a corrected outcome."
        initial={{ result: signal.result, tp: signal.tpLevel, pips: signal.pips }}
        onSubmit={(body) => run(() => api<Detail>(`/admin/signals/${signal.id}/correct-outcome`, { method: 'POST', body }), 'Outcome corrected.')} />}

      <Card title="Chart screenshots">
        {signal.images.length === 0 && <p className="muted">No screenshots yet.</p>}
        <div className="previews" style={{ justifyContent: 'flex-start' }}>
          {signal.images.map((img, i) => (
            <div className="preview" key={img.id}>
              <img src={img.url} alt={`Chart ${i + 1}`} />
              <button type="button" aria-label={`Delete chart ${i + 1}`} onClick={() => run(async () => { await api(`/admin/signals/${signal.id}/images/${img.id}`, { method: 'DELETE' }); return api<Detail>(`/signals/${signal.id}`); }, 'Screenshot removed.')}>×</button>
            </div>
          ))}
        </div>
        <label className="btn btn-secondary btn-sm" style={{ marginTop: 12 }}>
          Add screenshots
          <input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; if (f.length) void run(() => uploadFiles(signal.id, f), 'Screenshots added.'); }} />
        </label>
      </Card>

      <Card title="History"><Timeline updates={updates} /></Card>
    </div>
  );
}

function PostNote({ onPost }: { onPost: (m: string) => void }) {
  const [text, setText] = useState('');
  const submit = (e: FormEvent) => { e.preventDefault(); if (text.trim()) { onPost(text.trim()); setText(''); } };
  return (
    <form className="row" onSubmit={submit} style={{ marginTop: 12 }}>
      <div style={{ flex: 1, minWidth: 200 }}><Field label="Post an update" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Price approaching TP1…" /></div>
      <Button type="submit" variant="secondary" disabled={!text.trim()} style={{ alignSelf: 'flex-end' }}>Post</Button>
    </form>
  );
}

const nowLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/**
 * The outcome form, used both to close a signal and to correct a recorded outcome. The checks here only save a round trip: the server
 * enforces every rule (a win cannot carry negative pips, a trade that was entered cannot be cancelled, and so on).
 */
function OutcomeForm({ signal, title, intro, submitLabel, extra, initial, onSubmit }: {
  signal: FullSignal; title: string; intro?: string; submitLabel: string; extra: { key: 'note' | 'reason'; label: string; required: boolean };
  initial?: { result: Result; tp: number | null; pips: number | null }; onSubmit: (b: Record<string, unknown>) => void;
}) {
  const entered = !!signal.entryReachedAt;
  const options = RESULT_ORDER.filter((r) => !(entered && (r === 'cancelled' || r === 'expired')));
  const [result, setResult] = useState<Result>(initial?.result ?? 'tp_hit');
  const [tp, setTp] = useState(String(initial?.tp ?? 1));
  const [pips, setPips] = useState(initial?.pips == null ? '' : String(initial.pips));
  const [when, setWhen] = useState('');
  const [text, setText] = useState('');
  const [err, setErr] = useState<string>();
  const neverEntered = result === 'cancelled' || result === 'expired';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const p = pips.trim() === '' ? undefined : Number(pips.replace(',', '.'));
    if (p !== undefined && !Number.isFinite(p)) return setErr('Pips must be a number');
    if (result === 'tp_hit' && p !== undefined && p < 0) return setErr('A take profit hit cannot have negative pips');
    if (result === 'sl_hit' && p !== undefined && p > 0) return setErr('A stop loss hit cannot have positive pips');
    if (extra.required && text.trim().length < 3) return setErr('Give a short reason (at least 3 characters)');
    setErr(undefined);
    onSubmit({
      result, ...(result === 'tp_hit' ? { tpLevel: Number(tp) } : {}), ...(p !== undefined && !neverEntered ? { pips: p } : {}),
      ...(when ? { resultAt: new Date(when).toISOString() } : {}), ...(text.trim() ? { [extra.key]: text.trim() } : {}),
    });
  };
  const id = extra.key;
  return (
    <Card title={title}>
      <form className="stack" onSubmit={submit} noValidate aria-label={title}>
        {intro && <p className="muted small">{intro}</p>}
        {err && <Alert>{err}</Alert>}
        <div className="form-grid">
          <div className="field"><label htmlFor={`res-${id}`}>Result</label>
            <select id={`res-${id}`} className="input" value={result} onChange={(e) => setResult(e.target.value as Result)}>
              {options.map((r) => <option key={r} value={r}>{RESULT_LABEL[r]}</option>)}
            </select></div>
          {result === 'tp_hit' && (
            <div className="field"><label htmlFor={`tp-${id}`}>Which target</label>
              <select id={`tp-${id}`} className="input" value={tp} onChange={(e) => setTp(e.target.value)}>
                {signal.takeProfits.map((_, i) => <option key={i} value={i + 1}>TP{i + 1}</option>)}
              </select></div>
          )}
          {!neverEntered && <Field label="Pips / points" inputMode="decimal" value={pips} onChange={(e) => setPips(e.target.value)}
            hint={result === 'closed_manual' ? 'Needed for this to count as a win or a loss. Without it, it is shown as "closed, no outcome recorded".' : 'Negative for a loss'} />}
          <div className="field"><label htmlFor={`when-${id}`}>When did it happen? (optional)</label>
            <input id={`when-${id}`} className="input" type="datetime-local" value={when} max={nowLocal()} onChange={(e) => setWhen(e.target.value)} />
            <span className="hint muted small">Leave blank if it just happened.</span></div>
        </div>
        {entered && <p className="muted small" role="note">Entry was reached, so this signal can no longer be cancelled or expired.</p>}
        <Field label={extra.label} value={text} onChange={(e) => setText(e.target.value)} maxLength={300} />
        <div><Button type="submit" variant="secondary">{submitLabel}</Button></div>
      </form>
    </Card>
  );
}
