import type { IconName } from '../ui/Icon';
import type { Role } from '../../lib/roles';

/**
 * The dashboard's navigation, as data. Every destination here is an existing route (nothing is a placeholder); the sidebar renders it and the
 * tests read it, so a route cannot silently disappear from the menu.
 */
export interface NavItem { to: string; label: string; icon: IconName; end?: boolean; badge?: 'unread' | 'premium'; hint?: string; academy?: 'course' | 'exam' | 'challenge' | 'certificate' }
export interface NavGroup { id: string; label: string; icon: IconName; items: NavItem[]; audience?: 'staff' | 'admin' }

export const OVERVIEW: NavItem = { to: '/dashboard', label: 'Overview', icon: 'home', end: true };
/** The top-level item, shown above the groups. */
export const TOP_ITEMS: NavItem[] = [OVERVIEW];

export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'trading', label: 'Trading', icon: 'signals',
    items: [
      { to: '/signals', label: 'Signals', icon: 'signals' },
      { to: '/markets', label: 'Markets', icon: 'chart', hint: 'Live charts by TradingView' },
      { to: '/performance', label: 'Track record', icon: 'trophy' },
      { to: '/journal', label: 'Journal', icon: 'list', hint: 'Notes, goals and performance' },
      { to: '/ai', label: '4HUB AI', icon: 'spark', badge: 'premium', hint: '4HUB AI: questions are free to try; chart and journal analysis are premium' },
      { to: '/saved', label: 'Saved', icon: 'bookmark', hint: 'Saved signals' },
    ],
  },
  {
    id: 'learning', label: 'Trading Academy', icon: 'book',
    items: [
      { to: '/resources', label: 'Resources', icon: 'book', hint: 'Free educational videos' },
      { to: '/academy', label: 'My Course', icon: 'list', academy: 'course', end: false },
      { to: '/academy/exam', label: 'Final Exam', icon: 'flag', academy: 'exam' },
      { to: '/academy/challenge', label: 'Demo Challenge', icon: 'chart', academy: 'challenge' },
      { to: '/academy/certificate', label: 'My Certificate', icon: 'trophy', academy: 'certificate' },
    ],
  },
  {
    id: 'community', label: 'Community', icon: 'users',
    items: [
      { to: '/rooms', label: 'Community', icon: 'chat', hint: 'Community rooms' },
      { to: '/notifications', label: 'Notifications', icon: 'bell', badge: 'unread', end: true },
    ],
  },
  {
    id: 'marketplace', label: 'Marketplace', icon: 'store',
    items: [
      { to: '/marketplace', label: 'Marketplace', icon: 'store' },
      { to: '/purchases', label: 'My purchases', icon: 'box', hint: 'Purchases and downloads' },
      { to: '/licenses', label: 'Licences', icon: 'key' },
    ],
  },
  {
    id: 'staff', label: 'Staff', icon: 'flag', audience: 'staff',
    items: [
      { to: '/staff/moderation', label: 'Moderation', icon: 'flag' },
      { to: '/staff/rooms', label: 'Manage rooms', icon: 'chat' },
      { to: '/staff/reviews', label: 'Review moderation', icon: 'list' },
    ],
  },
  {
    id: 'admin', label: 'Admin', icon: 'shield', audience: 'admin',
    items: [
      { to: '/admin', label: 'Admin dashboard', icon: 'shield', end: true },
      { to: '/admin/analytics', label: 'Analytics', icon: 'chart' },
      { to: '/admin/users', label: 'Users', icon: 'users' },
      { to: '/admin/subscriptions', label: 'Subscriptions', icon: 'card' },
      { to: '/admin/purchases', label: 'Purchases', icon: 'box' },
      { to: '/admin/announcements', label: 'Announcements', icon: 'bell' },
      { to: '/admin/audit', label: 'Audit log', icon: 'list' },
      { to: '/admin/signals/new', label: 'Post signal', icon: 'signals' },
      { to: '/admin/billing', label: 'Revenue & billing', icon: 'card' },
      { to: '/admin/plans', label: 'Plans', icon: 'sliders' },
      { to: '/admin/marketplace', label: 'Marketplace listings', icon: 'store' },
      { to: '/admin/academy', label: 'Trading Academy admin', icon: 'book' },
      { to: '/admin/resources', label: 'Resources & training', icon: 'book' },
      { to: '/admin/social', label: 'Social accounts', icon: 'users' },
      { to: '/admin/ai-knowledge', label: 'AI knowledge', icon: 'spark' },
    ],
  },
];

export const ACCOUNT_ITEMS: NavItem[] = [
  { to: '/profile', label: 'Profile', icon: 'user' },
  { to: '/settings', label: 'Settings', icon: 'sliders', hint: 'Account, password and security' },
  { to: '/notifications/preferences', label: 'Notification preferences', icon: 'bell' },
  { to: '/billing', label: 'Billing', icon: 'card', hint: 'Membership and payments' },
];
export const UPGRADE_ITEM: NavItem = { to: '/pricing', label: 'Upgrade', icon: 'arrow' };

/** Groups this account may see. UX only: the API enforces every permission. */
export function visibleGroups(role: Role): NavGroup[] {
  return NAV_GROUPS.filter((g) => !g.audience || (g.audience === 'staff' ? role === 'moderator' || role === 'admin' : role === 'admin'));
}

/** True when `pathname` is this item's page (or, unless `end`, a page beneath it). */
export function isActivePath(pathname: string, item: Pick<NavItem, 'to' | 'end'>): boolean {
  if (pathname === item.to) return true;
  return !item.end && pathname.startsWith(`${item.to}/`);
}

/** The single most specific item matching the path, so /notifications/preferences does not also light up /notifications. */
export function activeItem(pathname: string, items: NavItem[]): NavItem | undefined {
  return items.filter((i) => isActivePath(pathname, i)).sort((a, b) => b.to.length - a.to.length)[0];
}
