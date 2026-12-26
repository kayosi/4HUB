import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { percent, shortDate, signedMoney, tone, KIND_LABEL, type Overview } from '../../lib/journal';
import { Alert, Button, ButtonLink, Card, Spinner } from '../ui';
import { ErrorState } from '../ui/states';

/** The journal on the Overview page: this month's imported results, active goals, latest entries and a quick note. */
export function JournalWidget() {
  const month = new Date().toISOString().slice(0, 7);
  const s = useAsync(() => api<Overview>(`/journal/overview?from=${month}-01`));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const text = note.trim();
    if (!text) return setMessage({ ok: false, text: 'Write something first.' });
    setBusy(true); setMessage(undefined);
    try {
      await api('/journal/entries', { method: 'POST', body: { kind: 'general', title: text.slice(0, 60), notes: text } });
      setNote(''); setMessage({ ok: true, text: 'Saved to your journal.' }); s.reload();
    } catch (err) { setMessage({ ok: false, text: (err as Error).message }); } finally { setBusy(false); }
  };

  return (
    <Card title="Your journal">
      {s.status === 'loading' && <Spinner label="Loading your journal" />}
      {s.status === 'error' && <ErrorState message={s.error.message} onRetry={s.reload} />}
      {s.status === 'ready' && (
        <div className="journal-home">
          <section aria-label="This month">
            <h3>This month</h3>
            {(s.data.metrics ?? []).length === 0
              ? <p className="muted small">No imported trades. Automatic MT5 import is not available yet, so results appear only once trades exist.</p>
              : (s.data.metrics ?? []).map((m) => (
                <p key={m.currency} className="small"><strong className={tone(m.realizedMinor)}>{signedMoney(m.realizedMinor, m.currency)}</strong> · {m.trades} trades · win rate {percent(m.winRate)}</p>
              ))}
          </section>
          <section aria-label="Active goals">
            <h3>Goals</h3>
            {(s.data.goals ?? []).length === 0 ? <p className="muted small">No active goals. <Link to="/journal/goals">Set one</Link></p>
              : <ul className="plain-list small">{(s.data.goals ?? []).slice(0, 3).map((g) => <li key={g.id}>{g.title}{g.progress !== null && <span className="muted"> · {Math.round(g.progress * 100)}%</span>}</li>)}</ul>}
          </section>
          <section aria-label="Latest entries">
            <h3>Latest entries</h3>
            {(s.data.recentEntries ?? []).length === 0 ? <p className="muted small">Nothing written yet.</p>
              : <ul className="plain-list small">{(s.data.recentEntries ?? []).map((x) => <li key={x.id}>{x.title || KIND_LABEL[x.kind]}<span className="muted"> · {shortDate(x.createdAt)}</span></li>)}</ul>}
          </section>
        </div>
      )}
      <form className="ai-quick" onSubmit={save} noValidate>
        <input className="input" aria-label="Quick journal note" placeholder="What did you learn today?" maxLength={1000} value={note} onChange={(e) => { setNote(e.target.value); setMessage(undefined); }} />
        <Button type="submit" small loading={busy}>Save note</Button>
      </form>
      {message && <Alert kind={message.ok ? 'success' : 'error'}>{message.text}</Alert>}
      <div className="row">
        <ButtonLink to="/journal" variant="secondary" small>Open journal</ButtonLink>
        <ButtonLink to="/journal/calendar" variant="ghost" small>Calendar</ButtonLink>
        <Link to="/ai" state={{ mode: 'journal' }} className="small">Ask 4HUB AI about my journal</Link>
      </div>
    </Card>
  );
}
