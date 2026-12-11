/** One place that says exactly what every analytics number means. The API returns these with each report and the dashboard displays them. */
export interface Definition { key: string; label: string; definition: string }
const d = (key: string, label: string, definition: string): Definition => ({ key, label, definition });

export const COMMON = 'All dates are UTC calendar days. The first and last chosen day are included in full. Reports never reach into the future.';

export const USER_DEFINITIONS: Definition[] = [
  d('total', 'Registered users', 'Every account that exists now, of any role. It does not depend on the date range.'),
  d('newUsers', 'New registrations', 'Accounts whose creation time falls inside the chosen range.'),
  d('active', 'Active users', 'People with at least one recorded action in the window ending at the end of the range (or now, if earlier): a chat message, a signal view, comment, reaction or save, a purchase or download, a review, or a report. Each person counts once. Logging in or browsing is not recorded durably, so it is not counted; this is a lower bound on real usage.'),
  d('roles', 'By role', 'Accounts grouped by their role now (free, moderator, admin). Premium is not a role.'),
  d('members', 'Members with access', 'People who currently hold at least one subscription that grants access (active, or in the renewal grace period), whether paid or granted by an administrator. Each person counts once.'),
];
export const REVENUE_DEFINITIONS: Definition[] = [
  d('gross', 'Gross revenue', 'The full amount of payments that were verified as successful and whose payment date is inside the range. Pending, failed and cancelled payments are never included. Each payment is one record, so repeated provider notifications cannot add it twice.'),
  d('refunded', 'Refunds', 'The refunded amount recorded on those same payments. A refund is attributed to the payment’s original date, not to the day it was refunded, so a refund issued later changes the figures of the period the sale belonged to.'),
  d('net', 'Net revenue', 'Gross revenue minus refunds.'),
  d('currency', 'Currencies', 'Amounts are shown per currency in minor units converted for display. Different currencies are never added together or converted.'),
  d('attempts', 'Payment attempts', 'Payments started in the range grouped by outcome. Failed, cancelled and pending payments are shown here only, never as revenue.'),
  d('source', 'Plans and products', 'Plan means a subscription payment; product means a marketplace purchase. Complimentary access granted by an administrator involves no payment and adds no revenue.'),
  d('newSubscriptions', 'New subscriptions', 'Subscriptions first created in the range. A renewal extends an existing subscription and is not counted as new. Paid and administrator-granted subscriptions are shown separately.'),
  d('states', 'Subscription states', 'A snapshot as of now (it ignores the range): active, in grace (renewal overdue but access kept), expired, and cancelled/ended by an administrator. This is the same count the billing dashboard shows.'),
];
export const SIGNAL_DEFINITIONS: Definition[] = [
  d('method', 'Methodology', 'Identical to the public track record: results come from the same calculation, so the numbers here always match what members see for the same filters.'),
  d('published', 'Published signals', 'Signals created in the range, grouped by the day or month they were published.'),
  d('outcomes', 'Wins, losses, unresolved', 'Wins and losses are signals that have a recorded result. Break-even results and signals not yet resolved are counted separately and do not enter the win rate.'),
  d('sufficient', 'Insufficient data', 'Win rate and average results are withheld until enough resolved signals exist, to avoid conclusions from a handful of trades.'),
];
export const MARKETPLACE_DEFINITIONS: Definition[] = [
  d('products', 'Products', 'Listings by status now. “Published in range” counts products first published inside the range.'),
  d('acquisitions', 'Acquisitions', 'Completed purchases, with the completion date inside the range. Paid purchases (a verified payment) and free acquisitions are always shown separately. Refunded ones are counted as acquired and also shown as refunded.'),
  d('downloads', 'Downloads', 'File downloads by customers with an entitlement. Administrator previews are not included. A person downloading twice counts twice; “unique downloaders” counts people.'),
  d('popularity', 'Popularity', 'Products ranked by acquisitions in the range (ties broken by name). Downloads and rating are shown alongside, not used for the ranking.'),
  d('reviews', 'Ratings', 'Only reviews that count publicly: published, from a completed and not revoked purchase. The average is across all time, not the range.'),
];
export const COMMUNITY_DEFINITIONS: Definition[] = [
  d('messages', 'Messages posted', 'Messages created in the range, including any later removed or hidden (those are also shown separately).'),
  d('participants', 'Active participants', 'People who posted at least one message in the range. Reading is not recorded, so this measures posting only.'),
  d('rooms', 'Room activity', 'Messages and posters per room in the range, for the busiest rooms.'),
  d('reports', 'Reports', 'Message reports filed in the range, with their current status. “Open now” is a snapshot and ignores the range.'),
  d('moderation', 'Moderation actions', 'Reports resolved or dismissed in the range, restrictions (mute or suspension) issued in the range, and messages hidden in the range.'),
];
