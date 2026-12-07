import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { buildQuery } from '../lib/signals';
import { fmtDate } from '../lib/billing';
import { reviewMessage, starText, type ReviewStatus, type StaffReview, type StaffReviewPage } from '../lib/reviews';
import { Alert, Button, Spinner } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';

const PAGE = 20;
type Action = 'hide' | 'remove' | 'restore';
const VERB: Record<Action, string> = { hide: 'Hide', remove: 'Remove', restore: 'Restore' };
const DONE: Record<Action, string> = { hide: 'hidden', remove: 'removed', restore: 'restored' };
const STATUS_LABEL: Record<ReviewStatus, string> = { published: 'Published', hidden: 'Hidden', removed: 'Removed' };
const actionsFor = (s: ReviewStatus): Action[] => (s === 'published' ? ['hide', 'remove'] : s === 'hidden' ? ['restore', 'remove'] : ['restore']);

function ActionForm({ r, action, onDone, onCancel }: { r: StaffReview; action: Action; onDone: (t: string) => void; onCancel: () => void }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (note.trim().length < 3) return setError('Give a short reason (at least 3 characters).');
    setBusy(true); setError('');
    try { await api(`/staff/marketplace/reviews/${r.id}/${action}`, { method: 'POST', body: { note: note.trim() } }); onDone(`Review of ${r.product.name} ${DONE[action]}.`); }
    catch (err) { setError(reviewMessage(err)); setBusy(false); }
  };
  return (
    <form className="stack" onSubmit={submit} noValidate aria-label={`${VERB[action]} review`}>
      <div className="field">
        <label htmlFor={`rn-${r.id}`}>Reason (kept in the audit log, not shown to the author)</label>
        <input id={`rn-${r.id}`} className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        {error && <span className="field-error" role="alert">{error}</span>}
      </div>
      <div className="row"><Button type="submit" small loading={busy}>{`Confirm ${action}`}</Button><Button type="button" small variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

/** Marketplace review moderation for moderators and administrators. */
export default function StaffReviews() {
  const [status, setStatus] = useState<ReviewStatus | ''>('');
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<{ id: string; action: Action } | null>(null);
  const [feedback, setFeedback] = useState('');
  const list = useAsync(() => api<StaffReviewPage>(`/staff/marketplace/reviews${buildQuery({ status: status || undefined, limit })}`), `${status}|${limit}`);

  return (
    <div className="stack">
      <div className="page-head"><h1>Marketplace reviews</h1><p className="muted">Hide, remove or restore customer reviews. Every action is recorded.</p></div>
      <div className="field" style={{ maxWidth: 240 }}>
        <label htmlFor="sr-status">Show</label>
        <select id="sr-status" className="input" value={status} onChange={(e) => { setStatus(e.target.value as ReviewStatus | ''); setLimit(PAGE); }}>
          <option value="">All reviews</option>
          {(Object.keys(STATUS_LABEL) as ReviewStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
      </div>
      {feedback && <Alert kind="success">{feedback}</Alert>}
      {list.status === 'loading' && <Spinner label="Loading reviews" />}
      {list.status === 'error' && <ErrorState message={reviewMessage(list.error)} onRetry={list.reload} />}
      {list.status === 'ready' && list.data.reviews.length === 0 && <EmptyState title={status ? 'No reviews match' : 'No reviews yet'} message={status ? 'Try a different status.' : 'Reviews appear here when buyers write them.'} />}
      {list.status === 'ready' && list.data.reviews.length > 0 && (
        <>
          <p className="muted small" role="status">Showing {list.data.reviews.length} of {list.data.total}</p>
          <ul className="admin-market-list" aria-label="Reviews">
            {list.data.reviews.map((r) => (
              <li key={r.id} className="purchase-card">
                <header className="purchase-head">
                  <div><strong>{r.product.name}</strong><p className="muted small" style={{ margin: 0 }}>{r.authorName} · {fmtDate(r.createdAt)}{r.editedAt ? ' · edited' : ''}</p></div>
                  <span className={`badge ${r.status === 'published' ? 'result-positive' : 'result-negative'}`}>{STATUS_LABEL[r.status]}</span>
                </header>
                <p style={{ margin: 0 }}><span aria-label={`${r.rating} out of 5`}>{starText(r.rating)}</span> {r.title && <strong>{r.title}</strong>}</p>
                <p className="plain-text">{r.body}</p>
                {!r.purchaseValid && <p className="small muted">The purchase behind this review was refunded, so it is not counted.</p>}
                {r.note && <p className="small muted">Staff note: {r.note}</p>}
                {open?.id === r.id
                  ? <ActionForm r={r} action={open.action} onCancel={() => setOpen(null)} onDone={(t) => { setOpen(null); setFeedback(t); list.reload(); }} />
                  : <div className="row">{actionsFor(r.status).map((a) => <Button key={a} small variant={a === 'remove' ? 'ghost' : 'secondary'} aria-label={`${VERB[a]} review of ${r.product.name} by ${r.authorName}`} onClick={() => { setFeedback(''); setOpen({ id: r.id, action: a }); }}>{VERB[a]}</Button>)}</div>}
              </li>
            ))}
          </ul>
          {list.data.hasMore && <Button variant="secondary" onClick={() => setLimit(limit + PAGE)}>Load more</Button>}
        </>
      )}
    </div>
  );
}
