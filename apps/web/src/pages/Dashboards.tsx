import RestrictionControls from '../components/moderation/RestrictionControls';
import { NO_RESTRICTIONS, type UserRestrictions } from '../lib/moderation';
import { useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Button, ButtonLink, Card, Spinner } from '../components/ui';
import { PURCHASE_LABEL, purchaseTone, type PurchaseItem } from '../lib/purchases';
import { SignalCard } from '../components/signals/parts';
import type { Signal } from '../lib/signals';
import { EmptyState, ErrorState } from '../components/ui/states';
import { ConfirmPanel } from '../components/admin/parts';
import { n, type DashboardSummary } from '../lib/admin';
import { Link } from 'react-router-dom';

interface Overview { greeting: string; role: string; premium: boolean; items: unknown[] }

function LatestSignals() {
  const s = useAsync(() => api<{ signals: Signal[] }>('/signals?limit=3'));
  return (
    <section className="stack" aria-label="Latest signals">
      <div className="row"><h2 style={{ margin: 0 }}>Latest signals</h2><ButtonLink to="/signals" variant="ghost" small>View all →</ButtonLink></div>
      {s.status === 'loading' && <Spinner />}
      {s.status === 'error' && <ErrorState message={s.error.message} onRetry={s.reload} />}
      {s.status === 'ready' && (s.data.signals.length === 0
        ? <EmptyState title="No signals yet" message="New signals will appear here." />
        : <div className="feed">{s.data.signals.map((x) => <SignalCard key={x.id} signal={x} />)}</div>)}
    </section>
  );
}

function MyProducts() {
  const s = useAsync(() => api<{ purchases: PurchaseItem[]; total: number }>('/marketplace/purchases?limit=3'));
  return (
    <Card title="Your bots and EAs">
      {s.status === 'loading' && <Spinner />}
      {s.status === 'error' && <ErrorState message={s.error.message} onRetry={s.reload} />}
      {s.status === 'ready' && (s.data.purchases.length === 0
        ? <EmptyState title="No bots or EAs yet" message="Products you buy or add for free will appear here." action={<ButtonLink to="/marketplace" variant="secondary" small>Browse marketplace</ButtonLink>} />
        : (<>
          <ul className="plain-list">{s.data.purchases.map((p) => <li key={p.id}><strong>{p.product.name}</strong> <span className={`badge ${purchaseTone(p.status)}`}>{PURCHASE_LABEL[p.status]}</span></li>)}</ul>
          <div className="row"><ButtonLink to="/purchases" variant="secondary" small>{`View all purchases (${s.data.total})`}</ButtonLink><ButtonLink to="/licenses" variant="ghost" small>My licences</ButtonLink></div>
        </>))}
    </Card>
  );
}

export function MemberDashboard() {
  const { user } = useAuth();
  const s = useAsync(() => api<Overview>('/member/overview'));
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Welcome, {user?.displayName}</h1>
        <p className="muted">Your member dashboard. <Badge accent>{user?.access.premium ? 'Premium' : 'Free'}</Badge></p>
      </div>
      {s.status === 'loading' && <Spinner />}
      {s.status === 'error' && <ErrorState message={s.error.message} onRetry={s.reload} />}
      {s.status === 'ready' && (
        <div className="grid grid-2">
          <Card title="Your content">
            {s.data.items.length === 0 ? (
              <EmptyState title="Nothing here yet" message="Content and community features will appear here as they launch." />
            ) : null}
          </Card>
          <Card title="Membership">
            {s.data.premium ? (
              <p>You have premium access.</p>
            ) : (
              <>
                <p className="muted">You are on the free plan. Premium plans will be available soon.</p>
                <ButtonLink to="/pricing" variant="secondary">View plans</ButtonLink>
              </>
            )}
          </Card>
        </div>
      )}
      <MyProducts />
      <LatestSignals />
    </div>
  );
}

interface AdminOverview { usersByRole: Record<string, number> }
interface AdminUsers { users: { id: string; email: string; displayName: string; role: string; premium: boolean; createdAt: string; restrictions?: UserRestrictions }[] }

/** Every section links to an implemented feature. `stat` comes from /admin/dashboard (real counts) when it loaded. */
function sections(s?: DashboardSummary): { title: string; text: string; to: string; cta: string; stat?: string }[] {
  return [
    { title: 'Users and roles', text: 'Search accounts, change staff roles, suspend or mute.', to: '/admin/users', cta: 'Manage users', stat: s && `${s.users.total} accounts` },
    { title: 'Subscriptions', text: 'Membership status, grants and expiry.', to: '/admin/subscriptions', cta: 'View subscriptions', stat: s && `${s.subscriptions.active} active` },
    { title: 'Payments', text: 'Revenue, transactions and refunds.', to: '/admin/billing', cta: 'Open billing', stat: s && `${n(s.payments.succeeded)} succeeded` },
    { title: 'Plans', text: 'Prices and plan availability.', to: '/admin/plans', cta: 'Manage plans' },
    { title: 'Trading signals', text: 'Post signals and record outcomes from each signal page.', to: '/signals', cta: 'Open signals', stat: s && `${n(s.signals.active)} active · ${n(s.signals.closed)} closed` },
    { title: 'Community rooms', text: 'Create, edit and archive rooms.', to: '/staff/rooms', cta: 'Manage rooms', stat: s && `${s.rooms.active} active` },
    { title: 'Reports and moderation', text: 'Review reported messages and act on them.', to: '/staff/moderation', cta: 'Open moderation', stat: s && `${s.reports.open} open reports` },
    { title: 'Resources and training', text: 'Add YouTube lessons and read requests from people who want training.', to: '/admin/resources', cta: 'Manage resources' },
    { title: 'Announcements', text: 'Send platform notices to members.', to: '/admin/announcements', cta: 'Announcements' },
    { title: 'Marketplace products', text: 'Publish products, files, images and versions.', to: '/admin/marketplace', cta: 'Manage listings', stat: s && `${n(s.products.published)} published · ${n(s.products.draft)} draft` },
    { title: 'Purchases and downloads', text: 'Who bought what, and who may still download.', to: '/admin/purchases', cta: 'View purchases', stat: s && `${n(s.purchases.completed)} completed` },
    { title: 'Licences', text: 'Look up, suspend or revoke licences.', to: '/admin/licenses', cta: 'Manage licences', stat: s && `${n(s.licenses.active)} active` },
    { title: 'Reviews', text: 'Moderate customer reviews.', to: '/staff/reviews', cta: 'Moderate reviews', stat: s && `${n(s.reviews.published)} published` },
    { title: 'Analytics', text: 'Users, revenue, signals, marketplace and community trends.', to: '/admin/analytics', cta: 'View analytics' },
    { title: 'Audit log', text: 'Read-only history of administrative actions.', to: '/admin/audit', cta: 'View audit log', stat: s && `${s.audit.last24h} in the last 24 hours` },
  ];
}

export function AdminDashboard() {
  const { user: me } = useAuth();
  const [roleError, setRoleError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [pendingRole, setPendingRole] = useState<{ id: string; name: string; role: string }>();
  const overview = useAsync(() => api<AdminOverview>('/admin/overview'));
  const summary = useAsync(() => api<DashboardSummary>('/admin/dashboard'));
  const users = useAsync(() => api<AdminUsers>('/admin/users?limit=25'));
  // Complimentary access. Every grant/revoke needs a reason, which is written to the audit log.
  const grant = async (id: string, name: string) => {
    const reason = window.prompt(`Why are you granting ${name} 30 days of premium?`);
    if (!reason || reason.trim().length < 3) return;
    try { await api(`/admin/users/${id}/subscription/grant`, { method: 'POST', body: { planCode: 'premium_monthly', reason: reason.trim() } }); users.reload(); }
    catch (e) { setRoleError(e instanceof Error ? e.message : 'Could not grant access'); }
  };
  const revoke = async (id: string, name: string) => {
    const reason = window.prompt(`Why are you ending ${name}'s premium access now?`);
    if (!reason || reason.trim().length < 3) return;
    try { await api(`/admin/users/${id}/subscription/revoke`, { method: 'POST', body: { reason: reason.trim() } }); users.reload(); }
    catch (e) { setRoleError(e instanceof Error ? e.message : 'Could not revoke access'); }
  };
  // A role change is high-impact (staff can act on other members), so it is confirmed, needs a reason and is audited by the server.
  const confirmRole = async (reason: string) => {
    if (!pendingRole) return;
    await api(`/admin/users/${pendingRole.id}/role`, { method: 'PATCH', body: { role: pendingRole.role, reason } });
    setNotice(`${pendingRole.name} is now ${pendingRole.role}.`); setPendingRole(undefined); users.reload(); overview.reload(); summary.reload();
  };
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Admin dashboard</h1>
        <p className="muted">Platform overview and management.</p>
        <ButtonLink to="/admin/signals/new">Post a signal</ButtonLink>
      </div>
      {overview.status === 'loading' && <Spinner />}
      {overview.status === 'error' && <ErrorState message={overview.error.message} onRetry={overview.reload} />}
      {overview.status === 'ready' && (
        <div className="grid grid-3">
          {['free', 'moderator', 'admin'].map((r) => (
            <Card key={r} title={`${r} accounts`}><div className="stat">{overview.data.usersByRole[r] ?? 0}</div></Card>
          ))}
        </div>
      )}
      {summary.status === 'ready' && (summary.data.users.activeSuspensions > 0 || summary.data.reports.open > 0) && (
        <Alert kind="info">
          {summary.data.reports.open > 0 && <>{summary.data.reports.open} open {summary.data.reports.open === 1 ? 'report needs' : 'reports need'} review. <Link to="/staff/moderation">Open moderation</Link>. </>}
          {summary.data.users.activeSuspensions > 0 && <>{summary.data.users.activeSuspensions} {summary.data.users.activeSuspensions === 1 ? 'account is' : 'accounts are'} currently blocked. <Link to="/admin/users?restriction=suspended">Review</Link></>}
        </Alert>
      )}
      <h2>Platform sections</h2>
      {summary.status === 'error' && <Alert kind="info">Live counts are unavailable right now. The sections below still work. <Button small variant="ghost" onClick={summary.reload}>Retry counts</Button></Alert>}
      <div className="grid grid-3" aria-label="Platform sections" role="list">
        {sections(summary.status === 'ready' ? summary.data : undefined).map((x) => (
          <div role="listitem" key={x.title}><Card title={x.title}>
            <p className="muted small">{x.text}</p>
            {x.stat && <p className="small"><strong>{x.stat}</strong></p>}
            <ButtonLink to={x.to} variant="secondary" small>{x.cta}</ButtonLink>
          </Card></div>
        ))}
      </div>
      <h2>Not available yet</h2>
      <ul className="plain-list muted small">
        <li><strong>Message browser.</strong> Community messages are moderated through reports; there is no standalone search of all messages.</li>
        <li><strong>Notification delivery log.</strong> Notifications are stored per member; no administrator history view exists.</li>
        <li><strong>Bulk actions.</strong> Every administrative action applies to one record at a time.</li>
      </ul>
      <h2>Recent users</h2>
      <p className="muted small">Roles are for staff. Premium comes from a paid or granted subscription. <Link to="/admin/users">Search all users</Link></p>
      {roleError && <Alert>{roleError}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      {pendingRole && <ConfirmPanel title={`Change ${pendingRole.name} to ${pendingRole.role}?`} message={pendingRole.role === 'free' ? 'This removes their staff permissions immediately.' : `This gives ${pendingRole.name} ${pendingRole.role} permissions immediately.`} confirmLabel="Change role" reasonRequired onConfirm={confirmRole} onCancel={() => setPendingRole(undefined)} />}
      {users.status === 'loading' && <Spinner />}
      {users.status === 'error' && <ErrorState message={users.error.message} onRetry={users.reload} />}
      {users.status === 'ready' && (users.data.users.length === 0 ? (
        <EmptyState title="No users yet" />
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Premium</th><th>Restrictions</th><th>Joined</th></tr></thead>
            <tbody>
              {users.data.users.map((u) => (
                <tr key={u.id}>
                  <td>{u.displayName}</td><td>{u.email}</td>
                  <td>
                    {u.id === me?.id ? <Badge>{u.role}</Badge> : (
                      <select className="input" style={{ minHeight: 36, width: 'auto' }} aria-label={`Role for ${u.displayName}`} value={u.role} onChange={(e) => { setRoleError(undefined); setNotice(undefined); setPendingRole({ id: u.id, name: u.displayName, role: e.target.value }); }}>
                        {['free', 'moderator', 'admin'].map((r) => <option key={r}>{r}</option>)}
                      </select>
                    )}
                  </td>
                  <td>
                    {u.premium ? <Badge accent>Subscribed</Badge> : <span className="muted">—</span>}{' '}
                    {u.premium
                      ? <Button small variant="ghost" onClick={() => revoke(u.id, u.displayName)}>Revoke</Button>
                      : <Button small variant="ghost" onClick={() => grant(u.id, u.displayName)}>Grant 30 days</Button>}
                  </td>
                  <td>{u.role === 'admin' ? <span className="muted">—</span> : <RestrictionControls userId={u.id} name={u.displayName} restrictions={u.restrictions ?? NO_RESTRICTIONS} onChange={(m) => { setNotice(m); users.reload(); summary.reload(); }} />}</td>
                  <td>{new Date(u.createdAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
