import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { timeAgo } from '../lib/signals';
import {
  CATEGORIES, categoryLabel, targetFor, type AppNotification, type NotificationCategory, type NotificationPage, type UnreadCounts,
} from '../lib/notifications';
import { useNotificationCounts } from '../notifications/NotificationsContext';
import { Alert, Badge, Button, ButtonLink, Spinner } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';

const PAGE = 20;
const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

function Item({ n, busy, onRead }: { n: AppNotification; busy: boolean; onRead: (n: AppNotification) => void }) {
  const unread = n.readAt === null;
  const target = targetFor(n);
  return (
    <li className="notif" data-unread={unread ? 'true' : undefined}>
      <div className="notif-main">
        <div className="notif-meta">
          {unread && <Badge accent>Unread</Badge>}
          <Badge>{categoryLabel(n.category)}</Badge>
          <time className="muted small" dateTime={n.createdAt} title={new Date(n.createdAt).toLocaleString()}>{timeAgo(n.createdAt)}</time>
        </div>
        <h3 className="notif-title">{n.title}</h3>
        {n.body && <p className="notif-body">{n.body}</p>}
      </div>
      <div className="notif-actions">
        {target && <Link className="btn btn-secondary btn-sm" to={target.to} onClick={() => { if (unread) onRead(n); }}>{target.label}</Link>}
        {unread && <Button small variant="ghost" loading={busy} aria-label={`Mark "${n.title}" as read`} onClick={() => onRead(n)}>Mark as read</Button>}
      </div>
    </li>
  );
}

/** The member's own notifications, newest first. Everything here goes through /api/notifications, which only ever returns the signed-in user's. */
export default function Notifications() {
  const { unread, byCategory, apply } = useNotificationCounts();
  const [category, setCategory] = useState<NotificationCategory | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [items, setItems] = useState<AppNotification[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [actionError, setActionError] = useState('');

  const query = (before?: number) => {
    const q = new URLSearchParams({ limit: String(PAGE) });
    if (before) q.set('before', String(before));
    if (category) q.set('category', category);
    if (unreadOnly) q.set('unread', 'true');
    return `/notifications?${q.toString()}`;
  };

  // First page, again whenever the filter changes (or the member retries).
  useEffect(() => {
    let alive = true;
    const q = new URLSearchParams({ limit: String(PAGE) });
    if (category) q.set('category', category);
    if (unreadOnly) q.set('unread', 'true');
    api<NotificationPage>(`/notifications?${q.toString()}`).then(
      (p) => {
        if (!alive) return;
        setItems(p.notifications); setHasMore(p.hasMore); setCursor(p.nextBefore); setPhase('ready');
        apply({ unread: p.unread, byCategory: p.byCategory });
      },
      (e: unknown) => { if (alive) { setError(errText(e)); setPhase('error'); } },
    );
    return () => { alive = false; };
  }, [category, unreadOnly, attempt, apply]);

  const restart = (next: { category?: NotificationCategory | null; unreadOnly?: boolean }) => {
    setPhase('loading'); setItems([]); setActionError(''); setMoreError('');
    if (next.category !== undefined) setCategory(next.category);
    if (next.unreadOnly !== undefined) setUnreadOnly(next.unreadOnly);
  };

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true); setMoreError('');
    try {
      const p = await api<NotificationPage>(query(cursor));
      setItems((cur) => [...cur, ...p.notifications.filter((n) => !cur.some((c) => c.id === n.id))]);
      setHasMore(p.hasMore); setCursor(p.nextBefore);
      apply({ unread: p.unread, byCategory: p.byCategory });
    } catch (e) { setMoreError(errText(e)); } finally { setLoadingMore(false); }
  };

  const markRead = async (n: AppNotification) => {
    setBusyId(n.id); setActionError('');
    try {
      const r = await api<{ notification: AppNotification } & UnreadCounts>(`/notifications/${n.id}/read`, { method: 'POST' });
      // In the "unread only" view a read notification no longer belongs, so it leaves the list; otherwise it just changes state.
      setItems((cur) => (unreadOnly ? cur.filter((x) => x.id !== n.id) : cur.map((x) => (x.id === n.id ? r.notification : x))));
      apply({ unread: r.unread, byCategory: r.byCategory });
    } catch (e) { setActionError(errText(e)); } finally { setBusyId(null); }
  };

  const markAll = async () => {
    setMarkingAll(true); setActionError('');
    try {
      const r = await api<{ updated: number } & UnreadCounts>('/notifications/read-all', { method: 'POST', body: category ? { category } : {} });
      const now = new Date().toISOString();
      setItems((cur) => (unreadOnly ? [] : cur.map((x) => (x.readAt === null && (!category || x.category === category) ? { ...x, readAt: now } : x))));
      apply({ unread: r.unread, byCategory: r.byCategory });
    } catch (e) { setActionError(errText(e)); } finally { setMarkingAll(false); }
  };

  const scopeUnread = category ? byCategory[category] : unread;
  const scopeName = category ? categoryLabel(category).toLowerCase() : null;

  return (
    <div className="stack">
      <div className="page-head row">
        <div>
          <h1>Notifications</h1>
          <p className="muted" role="status">{unread > 0 ? `${unread} unread` : 'You are all caught up.'}</p>
        </div>
        <div className="push row">
          <Button variant="secondary" small disabled={scopeUnread === 0} loading={markingAll} onClick={markAll}>
            {scopeName ? `Mark all ${scopeName} as read` : 'Mark all as read'}
          </Button>
          <ButtonLink to="/notifications/preferences" variant="ghost" small>Preferences</ButtonLink>
        </div>
      </div>

      <div className="notif-toolbar">
        <div className="notif-filters" role="group" aria-label="Filter by category">
          <Button small variant={category === null ? 'primary' : 'secondary'} aria-pressed={category === null} onClick={() => restart({ category: null })}>All</Button>
          {CATEGORIES.map((c) => (
            <Button key={c.id} small variant={category === c.id ? 'primary' : 'secondary'} aria-pressed={category === c.id} onClick={() => restart({ category: c.id })}>
              {c.label}{byCategory[c.id] > 0 ? ` (${byCategory[c.id]})` : ''}
            </Button>
          ))}
        </div>
        <label className="check"><input type="checkbox" checked={unreadOnly} onChange={(e) => restart({ unreadOnly: e.target.checked })} /> Unread only</label>
      </div>

      {actionError && <Alert>{actionError}</Alert>}
      {phase === 'loading' && <Spinner label="Loading notifications" />}
      {phase === 'error' && <ErrorState message={error} onRetry={() => { setPhase('loading'); setAttempt((a) => a + 1); }} />}
      {phase === 'ready' && items.length === 0 && (
        <EmptyState
          title={unreadOnly ? 'No unread notifications' : category ? `No ${categoryLabel(category).toLowerCase()} notifications` : 'No notifications yet'}
          message={unreadOnly || category ? 'Try a different filter to see more.' : 'New signals, payments, subscription changes and community activity will appear here.'}
        />
      )}
      {phase === 'ready' && items.length > 0 && (
        <ul className="notif-list" aria-label="Notifications, newest first">
          {items.map((n) => <Item key={n.id} n={n} busy={busyId === n.id} onRead={markRead} />)}
        </ul>
      )}
      {phase === 'ready' && moreError && <Alert>{moreError}</Alert>}
      {phase === 'ready' && hasMore && (
        <div className="notif-more"><Button variant="secondary" loading={loadingMore} onClick={loadMore}>{moreError ? 'Try again' : 'Load more'}</Button></div>
      )}
    </div>
  );
}
