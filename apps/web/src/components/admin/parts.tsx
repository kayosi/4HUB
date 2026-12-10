import { useState, type FormEvent, type ReactNode } from 'react';
import { Alert, Button } from '../ui';
import { ApiError } from '../../lib/api';

/** Previous / Next controls for a server-paginated list. Pages are small (25) so large tables are never loaded at once. */
export function Pager({ total, limit, offset, onChange, noun = 'results' }: { total: number; limit: number; offset: number; onChange: (offset: number) => void; noun?: string }) {
  if (total === 0) return null;
  const from = offset + 1; const to = Math.min(offset + limit, total);
  return (
    <nav className="pager row" aria-label="Pagination">
      <span className="muted small" role="status">{`Showing ${from}–${to} of ${total} ${noun}`}</span>
      <Button small variant="secondary" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>Previous</Button>
      <Button small variant="secondary" disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>Next</Button>
    </nav>
  );
}

/** A search form that applies filters only on submit (no request per keystroke). */
export function FilterBar({ label, initial, onApply, children }: { label: string; initial: string; onApply: (q: string) => void; children?: ReactNode }) {
  const [text, setText] = useState(initial);
  const submit = (e: FormEvent) => { e.preventDefault(); onApply(text.trim()); };
  return (
    <form className="filter-bar" role="search" aria-label={label} onSubmit={submit}>
      <input className="input" type="search" aria-label={label} placeholder={label} value={text} maxLength={100} onChange={(e) => setText(e.target.value)} />
      {children}
      <Button type="submit" variant="secondary">Search</Button>
    </form>
  );
}

/**
 * Inline confirmation for a high-impact action. States what will happen, can require a reason (it goes to the audit log),
 * and keeps the dialog open with the server's message when the request fails.
 */
export function ConfirmPanel({ title, message, confirmLabel, reasonRequired, onConfirm, onCancel }: {
  title: string; message: string; confirmLabel: string; reasonRequired?: boolean; onConfirm: (reason: string) => Promise<void>; onCancel: () => void;
}) {
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState<string>();
  const tooShort = reasonRequired && reason.trim().length < 3;
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (tooShort) return setError('Give a short reason (at least 3 characters). It is written to the audit log.');
    setBusy(true); setError(undefined);
    try { await onConfirm(reason.trim()); } catch (err) { setError(err instanceof ApiError || err instanceof Error ? err.message : 'Something went wrong'); setBusy(false); }
  };
  return (
    <form className="confirm-panel" role="alertdialog" aria-label={title} aria-describedby="confirm-msg" onSubmit={go}>
      <strong>{title}</strong>
      <p id="confirm-msg" className="small">{message}</p>
      <label className="small" htmlFor="confirm-reason">Reason{reasonRequired ? '' : ' (optional)'}</label>
      <input id="confirm-reason" className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
      {error && <Alert>{error}</Alert>}
      <div className="row"><Button type="submit" loading={busy}>{confirmLabel}</Button><Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}
