import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { buildQuery } from '../lib/signals';
import { fmtDate } from '../lib/billing';
import { LICENSE_STATUSES, licenseError, licenseLabel, licenseTone, type AdminLicense, type AdminLicensePage, type LicenseStatus } from '../lib/licenses';
import { Alert, Button, Spinner } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';

const PAGE = 20;
type Action = 'suspend' | 'reactivate' | 'revoke';
const VERB: Record<Action, string> = { suspend: 'Suspend', reactivate: 'Reactivate', revoke: 'Revoke' };

/** Which actions make sense for a licence, from its stored status (the server decides again). */
const actionsFor = (l: AdminLicense): Action[] => (l.storedStatus === 'revoked' || l.status === 'revoked' ? [] : l.storedStatus === 'suspended' ? ['reactivate', 'revoke'] : ['suspend', 'revoke']);

function ActionForm({ l, action, onDone, onCancel }: { l: AdminLicense; action: Action; onDone: (text: string) => void; onCancel: () => void }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (note.trim().length < 3) return setError('Give a short reason (at least 3 characters).');
    setBusy(true); setError('');
    try {
      await api(`/admin/marketplace/licenses/${l.id}/${action}`, { method: 'POST', body: { note: note.trim() } });
      onDone(`Licence for ${l.product.name} (${l.user.email}): ${action === 'revoke' ? 'revoked' : action === 'suspend' ? 'suspended' : 'reactivated'}.`);
    } catch (err) { setError(licenseError(err)); setBusy(false); }
  };
  return (
    <form className="stack" onSubmit={submit} noValidate aria-label={`${VERB[action]} licence`}>
      <div className="field">
        <label htmlFor={`note-${l.id}`}>Reason (kept in the audit log, not shown to the member)</label>
        <input id={`note-${l.id}`} className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        {error && <span className="field-error" role="alert">{error}</span>}
      </div>
      {action === 'revoke' && <p className="small negative" role="note">Revoking is permanent. The member would need to buy the product again to get a working licence.</p>}
      <div className="row">
        <Button type="submit" small loading={busy}>{action === 'revoke' ? 'Confirm revoke' : `Confirm ${action}`}</Button>
        <Button type="button" small variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

/** Administrator licence management: find a licence, then suspend, reactivate or revoke it with a recorded reason. */
export default function AdminLicenses() {
  const [status, setStatus] = useState<LicenseStatus | ''>('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<{ id: string; action: Action } | null>(null);
  const [feedback, setFeedback] = useState('');
  const list = useAsync(() => api<AdminLicensePage>(`/admin/marketplace/licenses${buildQuery({ status: status || undefined, q, limit })}`), `${status}|${q}|${limit}`);
  const search = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); setQ(String(new FormData(e.currentTarget).get('q') ?? '').trim()); setLimit(PAGE); };

  return (
    <div className="stack">
      <div className="page-head"><h1>Licences</h1><p className="muted">Look up, suspend, reactivate or revoke marketplace licences. Every change is recorded.</p></div>
      <div className="admin-market-controls">
        <form role="search" key={q} className="market-search" onSubmit={search}>
          <label htmlFor="al-q" className="sr-only">Search licences</label>
          <input id="al-q" className="input" type="search" name="q" defaultValue={q} placeholder="Key, email or product" maxLength={100} />
          <Button type="submit" variant="secondary">Search</Button>
        </form>
        <div className="field">
          <label htmlFor="al-status">Show</label>
          <select id="al-status" className="input" value={status} onChange={(e) => { setStatus(e.target.value as LicenseStatus | ''); setLimit(PAGE); }}>
            <option value="">All licences</option>
            {LICENSE_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </div>
      </div>
      {feedback && <Alert kind="success">{feedback}</Alert>}
      {list.status === 'loading' && <Spinner label="Loading licences" />}
      {list.status === 'error' && <ErrorState message={licenseError(list.error)} onRetry={list.reload} />}
      {list.status === 'ready' && list.data.licenses.length === 0 && (
        <EmptyState title={q || status ? 'No licences match' : 'No licences yet'} message={q || status ? 'Try a different search or status.' : 'Licences appear here when members buy or add products.'} />
      )}
      {list.status === 'ready' && list.data.licenses.length > 0 && (
        <>
          <p className="muted small" role="status">Showing {list.data.licenses.length} of {list.data.total}</p>
          <ul className="admin-market-list" aria-label="Licences">
            {list.data.licenses.map((l) => (
              <li key={l.id} className="purchase-card">
                <header className="purchase-head">
                  <div>
                    <strong>{l.product.name}</strong>
                    <p className="muted small" style={{ margin: 0 }}>{l.user.email}{l.user.name ? ` · ${l.user.name}` : ''}</p>
                  </div>
                  <span className={`badge ${licenseTone(l.status)}`}>{licenseLabel(l.status)}</span>
                </header>
                <code className="license-key">{l.licenseKey}</code>
                <dl className="kv">
                  <div><dt>Issued</dt><dd>{fmtDate(l.issuedAt)}</dd></div>
                  <div><dt>Expires</dt><dd>{l.expiresAt ? fmtDate(l.expiresAt) : 'Never'}</dd></div>
                  <div><dt>Checks</dt><dd>{l.validationCount}{l.lastValidatedAt ? ` · last ${fmtDate(l.lastValidatedAt)}` : ''}</dd></div>
                </dl>
                {l.note && <p className="small muted">Note: {l.note}</p>}
                {open?.id === l.id
                  ? <ActionForm l={l} action={open.action} onCancel={() => setOpen(null)} onDone={(t) => { setOpen(null); setFeedback(t); list.reload(); }} />
                  : <div className="row">{actionsFor(l).map((a) => <Button key={a} small variant={a === 'revoke' ? 'ghost' : 'secondary'} onClick={() => { setFeedback(''); setOpen({ id: l.id, action: a }); }} aria-label={`${VERB[a]} ${l.product.name} licence for ${l.user.email}`}>{VERB[a]}</Button>)}</div>}
              </li>
            ))}
          </ul>
          {list.data.hasMore && <Button variant="secondary" onClick={() => setLimit(limit + PAGE)}>Load more</Button>}
        </>
      )}
    </div>
  );
}
