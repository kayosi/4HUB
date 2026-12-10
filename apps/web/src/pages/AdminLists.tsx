import { useState } from 'react';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Button, Spinner } from '../components/ui';
import { AccessDenied, EmptyState, ErrorState } from '../components/ui/states';
import { FilterBar, Pager } from '../components/admin/parts';
import { PAGE_SIZE, fmtDateTime, query, type AdminPurchaseRow, type AdminSubscriptionRow, type AuditEntry, type Paged } from '../lib/admin';
import { fmtDate, formatMoney, SUBSCRIPTION_LABEL } from '../lib/billing';

/** Entity types the API actually writes to the audit log. Signal outcomes keep their own public history instead. */
const ENTITY_TYPES = ['user', 'payment', 'subscription', 'plan', 'community_room', 'room_message', 'message_report', 'announcement', 'marketplace_product', 'marketplace_version', 'marketplace_purchase', 'marketplace_license', 'marketplace_review'];
const failed = (e: Error) => (e instanceof ApiError && e.status === 403 ? <AccessDenied /> : null);

export function AdminSubscriptions() {
  const [f, setF] = useState({ q: '', status: '', source: '', offset: 0 });
  const list = useAsync(() => api<Paged & { subscriptions: AdminSubscriptionRow[] }>(`/admin/subscriptions${query({ limit: PAGE_SIZE, ...f })}`), JSON.stringify(f));
  return (
    <div className="stack">
      <div className="page-head"><h1>Subscriptions</h1><p className="muted">Membership status as the billing rules see it right now. Grant or revoke access from the user list.</p></div>
      <FilterBar label="Search member" initial={f.q} onApply={(q) => setF({ ...f, q, offset: 0 })}>
        <select className="input" aria-label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, offset: 0 })}>
          <option value="">Any status</option>{Object.entries(SUBSCRIPTION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select className="input" aria-label="Source" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value, offset: 0 })}>
          <option value="">Paid or granted</option><option value="payment">Paid</option><option value="admin_grant">Granted by admin</option>
        </select>
      </FilterBar>
      {list.status === 'loading' && <Spinner />}
      {list.status === 'error' && (failed(list.error) ?? <ErrorState message={list.error.message} onRetry={list.reload} />)}
      {list.status === 'ready' && (list.data.subscriptions.length === 0 ? <EmptyState title="No subscriptions match" /> : (
        <>
          <div className="table-wrap"><table className="stack">
            <thead><tr><th>Member</th><th>Plan</th><th>Status</th><th>Source</th><th>Period ends</th></tr></thead>
            <tbody>{list.data.subscriptions.map((s) => (
              <tr key={s.id}>
                <td data-label="Member">{s.user.name}<br /><span className="muted small">{s.user.email}</span></td><td data-label="Plan">{s.plan ?? s.tier}</td>
                <td data-label="Status"><Badge accent={s.hasAccess}>{SUBSCRIPTION_LABEL[s.status]}</Badge>{s.cancelAtPeriodEnd && <span className="muted small"> · cancels at end</span>}</td>
                <td data-label="Source">{s.source === 'admin_grant' ? 'Granted' : 'Paid'}</td><td data-label="Period ends">{fmtDate(s.periodEnd)}</td>
              </tr>))}</tbody>
          </table></div>
          <Pager total={list.data.total} limit={list.data.limit} offset={list.data.offset} noun="subscriptions" onChange={(offset) => setF({ ...f, offset })} />
        </>
      ))}
    </div>
  );
}

export function AdminPurchases() {
  const [f, setF] = useState({ q: '', status: '', offset: 0 });
  const list = useAsync(() => api<Paged & { purchases: AdminPurchaseRow[] }>(`/admin/marketplace/purchases${query({ limit: PAGE_SIZE, ...f })}`), JSON.stringify(f));
  return (
    <div className="stack">
      <div className="page-head"><h1>Purchases and entitlements</h1><p className="muted">A purchase grants downloads only while it is completed and not revoked.</p></div>
      <FilterBar label="Search member or product" initial={f.q} onApply={(q) => setF({ ...f, q, offset: 0 })}>
        <select className="input" aria-label="Purchase status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, offset: 0 })}>
          <option value="">Any status</option>{['pending', 'completed', 'failed', 'cancelled', 'refunded'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </FilterBar>
      {list.status === 'loading' && <Spinner />}
      {list.status === 'error' && (failed(list.error) ?? <ErrorState message={list.error.message} onRetry={list.reload} />)}
      {list.status === 'ready' && (list.data.purchases.length === 0 ? <EmptyState title="No purchases match" /> : (
        <>
          <div className="table-wrap"><table className="stack">
            <thead><tr><th>Date</th><th>Member</th><th>Product</th><th>Amount</th><th>Status</th><th>Downloads</th></tr></thead>
            <tbody>{list.data.purchases.map((p) => (
              <tr key={p.id}>
                <td data-label="Date">{fmtDate(p.createdAt)}</td><td data-label="Member">{p.user.name}<br /><span className="muted small">{p.user.email}</span></td><td data-label="Product">{p.product.name}</td>
                <td data-label="Amount">{p.amountMinor === 0 ? 'Free' : formatMoney(p.amountMinor, p.currency)}</td>
                <td data-label="Status"><Badge accent={p.entitled}>{p.status}</Badge>{p.entitled ? <span className="muted small"> · can download</span> : p.revokedAt ? <span className="muted small"> · access revoked</span> : null}</td>
                <td data-label="Downloads">{p.downloads}{p.lastDownloadAt ? <span className="muted small"> · last {fmtDate(p.lastDownloadAt)}</span> : null}</td>
              </tr>))}</tbody>
          </table></div>
          <Pager total={list.data.total} limit={list.data.limit} offset={list.data.offset} noun="purchases" onChange={(offset) => setF({ ...f, offset })} />
        </>
      ))}
    </div>
  );
}

export function AdminAudit() {
  const [f, setF] = useState({ q: '', entityType: '', from: '', offset: 0 });
  const list = useAsync(() => api<Paged & { entries: AuditEntry[] }>(`/admin/audit-logs${query({ limit: PAGE_SIZE, q: f.q, entityType: f.entityType, from: f.from ? new Date(f.from).toISOString() : '', offset: f.offset })}`), JSON.stringify(f));
  const [open, setOpen] = useState<string>();
  return (
    <div className="stack">
      <div className="page-head"><h1>Audit log</h1><p className="muted">Read-only history of administrative and money-related actions. Secrets are never shown.</p></div>
      <FilterBar label="Search action" initial={f.q} onApply={(q) => setF({ ...f, q, offset: 0 })}>
        <select className="input" aria-label="Entity type" value={f.entityType} onChange={(e) => setF({ ...f, entityType: e.target.value, offset: 0 })}>
          <option value="">All records</option>{ENTITY_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
        </select>
        <input className="input" type="date" aria-label="From date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, offset: 0 })} />
      </FilterBar>
      {list.status === 'loading' && <Spinner />}
      {list.status === 'error' && (failed(list.error) ?? <ErrorState message={list.error.message} onRetry={list.reload} />)}
      {list.status === 'ready' && (list.data.entries.length === 0 ? <EmptyState title="No audit entries match" /> : (
        <>
          <div className="table-wrap"><table className="stack">
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th></th></tr></thead>
            <tbody>{list.data.entries.map((e) => (
              <tr key={e.id}>
                <td data-label="When">{fmtDateTime(e.at)}</td><td data-label="Who">{e.actor ? (e.actor.name ?? e.actor.email ?? 'Unknown') : <span className="muted">System</span>}</td>
                <td data-label="Action"><code>{e.action}</code>{open === e.id && <pre className="audit-data" aria-label="Details">{JSON.stringify(e.data, null, 2)}</pre>}</td>
                <td data-label="Record">{e.entityType}{e.entityId ? <span className="muted small"> · {e.entityId.slice(0, 8)}</span> : null}</td>
                <td><Button small variant="ghost" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? undefined : e.id)}>{open === e.id ? 'Hide details' : 'Details'}</Button></td>
              </tr>))}</tbody>
          </table></div>
          <Pager total={list.data.total} limit={list.data.limit} offset={list.data.offset} noun="entries" onChange={(offset) => setF({ ...f, offset })} />
        </>
      ))}
      <Alert kind="info">Entries cannot be edited or deleted from the dashboard.</Alert>
    </div>
  );
}
