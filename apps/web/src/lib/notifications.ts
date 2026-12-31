export type NotificationCategory = 'signal' | 'subscription' | 'payment' | 'community' | 'announcement' | 'academy';

export const CATEGORIES: { id: NotificationCategory; label: string }[] = [
  { id: 'signal', label: 'Signals' },
  { id: 'subscription', label: 'Subscription' },
  { id: 'payment', label: 'Payments' },
  { id: 'community', label: 'Community' },
  { id: 'announcement', label: 'Announcements' },
  { id: 'academy', label: 'Academy' },
];
export const categoryLabel = (c: string) => CATEGORIES.find((x) => x.id === c)?.label ?? c;

export interface AppNotification {
  id: string;
  seq: number;
  category: NotificationCategory;
  type: string;
  title: string;
  body: string;
  /** Ids for deep links only (signalId, paymentId, roomSlug, ...). */
  data: Record<string, unknown>;
  createdAt: string;
  readAt: string | null;
}

export interface UnreadCounts { unread: number; byCategory: Record<NotificationCategory, number> }
export const NO_UNREAD: UnreadCounts = { unread: 0, byCategory: { signal: 0, subscription: 0, payment: 0, community: 0, announcement: 0, academy: 0 } };

export interface NotificationPage extends UnreadCounts { notifications: AppNotification[]; hasMore: boolean; nextBefore: number | null }

/** "99+" keeps the badge a fixed, small width. */
export const badgeText = (n: number) => (n > 99 ? '99+' : String(n));

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** Where a notification leads, if anywhere. Built only from ids the server put in `data`, and always an in-app path. */
export function targetFor(n: Pick<AppNotification, 'category' | 'data'>): { to: string; label: string } | null {
  if (n.category === 'academy') {
    const kind = str(n.data.kind) ?? '';
    const page = kind === 'exam_unlocked' ? '/academy/exam' : kind === 'certificate_ready' ? '/academy/certificate'
      : /challenge|mt5|sync|rule/.test(kind) ? '/academy/challenge' : '/academy';
    return { to: page, label: 'Open Trading Academy' };
  }
  const signalId = str(n.data.signalId);
  if (signalId) return { to: `/signals/${encodeURIComponent(signalId)}`, label: 'View signal' };
  const paymentId = str(n.data.paymentId);
  if (n.category === 'payment' && paymentId) return { to: `/billing/payments/${encodeURIComponent(paymentId)}`, label: 'View payment' };
  if (n.category === 'subscription') return { to: '/billing', label: 'View billing' };
  const room = str(n.data.roomSlug);
  if (room) return { to: `/rooms/${encodeURIComponent(room)}`, label: 'Open room' };
  return null;
}
