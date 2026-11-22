import { badgeText } from '../../lib/notifications';
import { useNotificationCounts } from '../../notifications/NotificationsContext';

/** The unread count for navigation links: a compact number for sighted users and "(3 unread)" for screen readers. Nothing at zero. */
export default function UnreadBadge() {
  const { unread } = useNotificationCounts();
  if (unread <= 0) return null;
  return (
    <>
      <span className="nav-badge" aria-hidden="true">{badgeText(unread)}</span>
      {/* A real space between the elements: whitespace inside the hidden span is collapsed, which would run the words together. */}
      {' '}
      <span className="sr-only">({unread} unread)</span>
    </>
  );
}
