import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import type { Resource } from '../../lib/resources';
import { categoryLabel, type RoomSummary } from '../../lib/rooms';
import { useNotificationCounts } from '../../notifications/NotificationsContext';
import { Badge, ButtonLink, Card } from '../ui';
import { Icon, type IconName } from '../ui/Icon';
import { EmptyState, ErrorState } from '../ui/states';
import { DEFAULT_INTERVAL, DEFAULT_SYMBOL } from '../../lib/tradingview';

const TradingViewChart = lazy(() => import('../markets/TradingViewChart'));

const QUICK: { to: string; label: string; text: string; icon: IconName }[] = [
  { to: '/signals', label: 'Signals', text: 'Trade ideas with entries and targets', icon: 'signals' },
  { to: '/markets', label: 'Markets', text: 'Live charts for analysis', icon: 'chart' },
  { to: '/journal', label: 'Journal', text: 'Notes, goals and results', icon: 'list' },
  { to: '/resources', label: 'Resources', text: 'Courses and video lessons', icon: 'book' },
  { to: '/rooms', label: 'Community', text: 'Rooms for discussion', icon: 'chat' },
  { to: '/marketplace', label: 'Marketplace', text: 'Trading bots and Expert Advisors', icon: 'store' },
];

export function QuickAccess() {
  return (
    <nav className="quick-grid" aria-label="Quick access">
      {QUICK.map((q) => (
        <Link key={q.to} to={q.to} className="quick-card">
          <span className="quick-icon"><Icon name={q.icon} size={22} /></span>
          <span><strong>{q.label}</strong><span className="muted small quick-text">{q.text}</span></span>
        </Link>
      ))}
    </nav>
  );
}

export function MarketPreview() {
  return (
    <section className="stack" aria-label="Market chart">
      <div className="row row-between">
        <h2 style={{ margin: 0 }}>Markets</h2>
        <ButtonLink to="/markets" variant="ghost" small>Open full chart →</ButtonLink>
      </div>
      <Suspense fallback={<Card><p className="muted">Loading chart…</p></Card>}>
        <TradingViewChart symbol={DEFAULT_SYMBOL} interval={DEFAULT_INTERVAL} height="clamp(280px, 40vh, 380px)" deferUntilVisible title="XAUUSD chart preview" />
      </Suspense>
    </section>
  );
}

export function MembershipCard() {
  const { user } = useAuth();
  const { unread } = useNotificationCounts();
  const premium = !!user?.access.premium;
  return (
    <Card title="Your account">
      <p style={{ marginBottom: 'var(--space-3)' }}>
        <Badge accent>{premium ? 'Premium' : 'Free'}</Badge>{' '}
        <span className="muted">{premium ? 'You have access to premium signals and rooms.' : 'Premium signals and rooms are locked on the free plan.'}</span>
      </p>
      <div className="row">
        {premium ? <ButtonLink to="/billing" variant="secondary" small>Billing</ButtonLink> : <ButtonLink to="/pricing" small>See premium plans</ButtonLink>}
        <ButtonLink to="/notifications" variant="ghost" small>{unread > 0 ? `Notifications (${unread} unread)` : 'Notifications'}</ButtonLink>
      </div>
    </Card>
  );
}

export function RecentResources() {
  const s = useAsync(() => api<{ resources: Resource[] }>('/resources'));
  return (
    <Card title="Recent resources">
      {s.status === 'loading' && <p className="muted">Loading…</p>}
      {s.status === 'error' && <ErrorState message={s.error.message} onRetry={s.reload} />}
      {s.status === 'ready' && (s.data.resources.length === 0
        ? <EmptyState title="No resources yet" message="Video lessons will appear here when they are published." />
        : (
          <>
            <ul className="plain-list">
              {s.data.resources.slice(0, 3).map((r) => <li key={r.id}><Link to="/resources"><Icon name="play" size={14} /> {r.title}</Link></li>)}
            </ul>
            <ButtonLink to="/resources" variant="ghost" small>All resources →</ButtonLink>
          </>
        ))}
    </Card>
  );
}

export function CommunityRooms() {
  const s = useAsync(() => api<{ rooms: RoomSummary[] }>('/rooms'));
  return (
    <Card title="Community rooms">
      {s.status === 'loading' && <p className="muted">Loading…</p>}
      {s.status === 'error' && <ErrorState message={s.error.message} onRetry={s.reload} />}
      {s.status === 'ready' && (s.data.rooms.length === 0
        ? <EmptyState title="No rooms yet" message="Community rooms will appear here." />
        : (
          <>
            <ul className="plain-list">
              {s.data.rooms.slice(0, 4).map((r) => (
                <li key={r.id}>
                  <Link to={`/rooms/${r.slug}`}>{r.name}</Link>{' '}
                  <span className="muted small">{categoryLabel(r.category)}{r.locked ? ' · Premium' : ''}</span>
                </li>
              ))}
            </ul>
            <ButtonLink to="/rooms" variant="ghost" small>All rooms →</ButtonLink>
          </>
        ))}
    </Card>
  );
}
