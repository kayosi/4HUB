import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, ButtonLink, Card, Spinner } from '../components/ui';
import { AccessDenied, EmptyState, ErrorState } from '../components/ui/states';
import { FilterBar, Pager } from '../components/admin/parts';
import { PAGE_SIZE, ROLE_OPTIONS, fmtDateTime, query, type AdminUser, type AdminUserDetail, type Paged } from '../lib/admin';
import { fmtDate } from '../lib/billing';
import { ApiError } from '../lib/api';

export default function AdminUsers() {
  const [f, setF] = useState({ q: '', role: '', restriction: '', offset: 0 });
  const list = useAsync(() => api<Paged & { users: (AdminUser & { restrictions?: { muted: unknown; suspended: unknown } })[] }>(`/admin/users${query({ limit: PAGE_SIZE, ...f })}`), JSON.stringify(f));
  return (
    <div className="stack">
      <div className="page-head"><h1>Users</h1><p className="muted">Search accounts, then open one to see its status and manage it.</p></div>
      <FilterBar label="Search name or email" initial={f.q} onApply={(q) => setF({ ...f, q, offset: 0 })}>
        <select className="input" aria-label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value, offset: 0 })}>
          <option value="">All roles</option>{ROLE_OPTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        <select className="input" aria-label="Restriction" value={f.restriction} onChange={(e) => setF({ ...f, restriction: e.target.value, offset: 0 })}>
          <option value="">Any restriction</option><option value="suspended">Suspended</option><option value="muted">Muted</option>
        </select>
      </FilterBar>
      {list.status === 'loading' && <Spinner />}
      {list.status === 'error' && (list.error instanceof ApiError && list.error.status === 403 ? <AccessDenied /> : <ErrorState message={list.error.message} onRetry={list.reload} />)}
      {list.status === 'ready' && (list.data.users.length === 0 ? <EmptyState title="No users match" message="Try a different search or clear the filters." /> : (
        <>
          <div className="table-wrap"><table className="stack">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Joined</th><th></th></tr></thead>
            <tbody>{list.data.users.map((u) => (
              <tr key={u.id}>
                <td data-label="Name">{u.displayName}</td><td data-label="Email">{u.email}</td><td data-label="Role"><Badge>{u.role}</Badge></td>
                <td data-label="Status">{u.premium ? <Badge accent>Subscribed</Badge> : <span className="muted">Free</span>}</td>
                <td data-label="Joined">{fmtDate(u.createdAt)}</td>
                <td><Link className="btn btn-ghost btn-sm" to={`/admin/users/${u.id}`} aria-label={`Open ${u.displayName}`}>Open</Link></td>
              </tr>))}</tbody>
          </table></div>
          <Pager total={list.data.total} limit={list.data.limit} offset={list.data.offset} noun="users" onChange={(offset) => setF({ ...f, offset })} />
        </>
      ))}
    </div>
  );
}

export function AdminUserView() {
  const { id = '' } = useParams();
  const d = useAsync(() => api<AdminUserDetail>(`/admin/users/${id}`), id);
  return (
    <div className="stack">
      <div className="page-head"><ButtonLink to="/admin/users" variant="ghost" small>← All users</ButtonLink></div>
      {d.status === 'loading' && <Spinner />}
      {d.status === 'error' && (d.error instanceof ApiError && d.error.status === 404 ? <EmptyState title="User not found" action={<ButtonLink to="/admin/users" variant="secondary" small>Back to users</ButtonLink>} /> : <ErrorState message={d.error.message} onRetry={d.reload} />)}
      {d.status === 'ready' && (
        <>
          <div className="page-head"><h1>{d.data.user.displayName}</h1><p className="muted">{d.data.user.email} · <Badge>{d.data.user.role}</Badge> · joined {fmtDate(d.data.user.createdAt)}</p></div>
          <div className="grid grid-3">
            <Card title="Subscription">{d.data.subscriptions.length === 0 ? <p className="muted small">No subscription.</p> : d.data.subscriptions.map((s) => <p key={s.tier} className="small">{s.plan ?? s.tier}: <Badge accent={s.status === 'active'}>{s.status}</Badge><br /><span className="muted">until {fmtDate(s.periodEnd)} · {s.source === 'admin_grant' ? 'granted by admin' : 'paid'}</span></p>)}</Card>
            <Card title="Restrictions">
              {!d.data.restrictions.muted && !d.data.restrictions.suspended ? <p className="muted small">None active.</p> : (
                <ul className="plain-list small">
                  {d.data.restrictions.suspended && <li><Badge>Account suspended</Badge> {d.data.restrictions.suspended.reason}</li>}
                  {d.data.restrictions.muted && <li><Badge>Muted</Badge> {d.data.restrictions.muted.reason}</li>}
                </ul>)}
              <p className="muted small">Suspend, mute or lift from the Users section of the <Link to="/admin">dashboard</Link>.</p>
            </Card>
            <Card title="Records"><ul className="plain-list small"><li>Payments: {d.data.counts.payments}</li><li>Purchases: {d.data.counts.purchases}</li><li>Licences: {d.data.counts.licenses}</li></ul></Card>
          </div>
          <h2>Recent administrative activity</h2>
          {d.data.recentActivity.length === 0 ? <p className="muted">No administrative actions recorded for this user.</p> : (
            <ul className="plain-list">{d.data.recentActivity.map((a) => <li key={a.id}><code>{a.action}</code> <span className="muted small">{fmtDateTime(a.at)}</span></li>)}</ul>)}
          <Alert kind="info">Roles and restrictions are changed from the dashboard user table, where each change asks for confirmation and a reason.</Alert>
        </>
      )}
    </div>
  );
}
