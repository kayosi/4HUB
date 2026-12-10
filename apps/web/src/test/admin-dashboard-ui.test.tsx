import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fail, posts, renderAt, start, type Reply, type Server } from './marketplace-harness';

afterEach(() => vi.unstubAllGlobals());
const body = (b: unknown): Reply => ({ body: b });
const serve = (role: string | null, route: Server['route']) => start(role, { route });
const gets = (s: { calls: { method: string; url: string }[] }, prefix: string) => s.calls.filter((c) => c.method === 'GET' && c.url.startsWith(prefix));

const summary = {
  users: { total: 42, activeSuspensions: 2, activeMutes: 1 }, subscriptions: { active: 9 }, payments: { succeeded: 12 }, signals: { active: 3, closed: 5 },
  rooms: { active: 4, archived: 1 }, reports: { open: 3, resolved: 0, dismissed: 0 }, products: { published: 6, draft: 2 }, purchases: { completed: 7 },
  licenses: { active: 7 }, reviews: { published: 4 }, audit: { last24h: 15 },
};
const user = (n: number, over: object = {}) => ({ id: `user-${n}`, email: `user${n}@x.co`, displayName: `User ${n}`, role: 'free', premium: false, createdAt: '2026-01-01T00:00:00Z', ...over });
const usersPage = (rows: object[], total = rows.length, offset = 0) => body({ users: rows, total, limit: 25, offset });
const base = (url: string): Reply | undefined => {
  if (url.startsWith('/api/admin/overview')) return body({ usersByRole: { free: 3, moderator: 1, admin: 1 } });
  if (url.startsWith('/api/admin/dashboard')) return body(summary);
  return undefined;
};

describe('admin dashboard hub', () => {
  it('shows real counts per section, links to each implemented area, and says what is not available', async () => {
    serve('admin', (url) => base(url) ?? (url.startsWith('/api/admin/users') ? usersPage([]) : undefined));
    renderAt('/admin');
    const sections = await screen.findByRole('list', { name: 'Platform sections' });
    expect(await within(sections).findByText('42 accounts')).toBeInTheDocument();
    expect(within(sections).getByText('3 open reports')).toBeInTheDocument();
    expect(within(sections).getByText('6 published · 2 draft')).toBeInTheDocument();
    const href = (name: string) => within(sections).getByRole('link', { name }).getAttribute('href');
    expect(href('Manage users')).toBe('/admin/users'); expect(href('Open billing')).toBe('/admin/billing'); expect(href('Manage licences')).toBe('/admin/licenses');
    expect(href('View purchases')).toBe('/admin/purchases'); expect(href('View audit log')).toBe('/admin/audit'); expect(href('Open moderation')).toBe('/staff/moderation');
    expect(screen.getByRole('heading', { name: 'Not available yet' })).toBeInTheDocument();
    expect(screen.getByText(/no standalone search of all messages/i)).toBeInTheDocument();
  });

  it('still shows every section when the live counts fail, and lets the admin retry', async () => {
    let n = 0;
    serve('admin', (url) => (url.startsWith('/api/admin/dashboard') ? (n++ === 0 ? fail(500, 'INTERNAL', 'x') : body(summary)) : (base(url) ?? (url.startsWith('/api/admin/users') ? usersPage([]) : undefined))));
    renderAt('/admin');
    expect(await screen.findByText(/live counts are unavailable/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View audit log' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry counts' }));
    expect(await screen.findByText('42 accounts')).toBeInTheDocument();
  });

  it('asks for confirmation and a reason before changing a role, and sends both', async () => {
    const s = serve('admin', (url, method) => {
      if (method === 'PATCH' && url === '/api/admin/users/user-1/role') return body({ user: user(1, { role: 'moderator' }) });
      return base(url) ?? (url.startsWith('/api/admin/users') ? usersPage([user(1)]) : undefined);
    });
    renderAt('/admin');
    await userEvent.selectOptions(await screen.findByLabelText('Role for User 1'), 'moderator');
    expect(posts(s)).toHaveLength(0); // nothing is sent by merely choosing
    const dialog = screen.getByRole('alertdialog', { name: /change user 1 to moderator/i });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change role' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/short reason/i);
    expect(posts(s)).toHaveLength(0);
    await userEvent.type(within(dialog).getByLabelText(/reason/i), 'Joins the moderation team');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change role' }));
    await waitFor(() => expect(posts(s)[0]).toMatchObject({ method: 'PATCH', url: '/api/admin/users/user-1/role', body: { role: 'moderator', reason: 'Joins the moderation team' } }));
    expect(await screen.findByText('User 1 is now moderator.')).toBeInTheDocument();
  });

  it('cancelling the confirmation sends nothing, and a server refusal is shown and keeps the dialog open', async () => {
    const s = serve('admin', (url, method) => (method === 'PATCH' ? fail(400, 'BAD_REQUEST', 'You cannot change your own role') : (base(url) ?? (url.startsWith('/api/admin/users') ? usersPage([user(1)]) : undefined))));
    renderAt('/admin');
    await userEvent.selectOptions(await screen.findByLabelText('Role for User 1'), 'admin');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument(); expect(posts(s)).toHaveLength(0);
    await userEvent.selectOptions(screen.getByLabelText('Role for User 1'), 'admin');
    await userEvent.type(screen.getByLabelText(/reason/i), 'testing refusal');
    await userEvent.click(screen.getByRole('button', { name: 'Change role' }));
    expect(await screen.findByText('You cannot change your own role')).toBeInTheDocument();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });
});

describe('admin users list', () => {
  it('searches, filters, paginates, and has empty and error states', async () => {
    let fails = 1;
    const s = serve('admin', (url) => {
      if (!url.startsWith('/api/admin/users?')) return undefined;
      if (fails-- > 0) return fail(500, 'INTERNAL', 'Something went wrong');
      if (url.includes('q=nobody')) return usersPage([]);
      return url.includes('offset=25') ? usersPage([user(26)], 26, 25) : usersPage([user(1)], 26, 0);
    });
    renderAt('/admin/users');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('User 1')).toBeInTheDocument();
    expect(screen.getByText('Showing 1–25 of 26 users')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('User 26')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'moderator');
    await waitFor(() => expect(gets(s, '/api/admin/users?').some((c) => c.url.includes('role=moderator') && c.url.includes('offset=0'))).toBe(true));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search name or email' }), 'nobody{enter}');
    expect(await screen.findByText('No users match')).toBeInTheDocument();
    await waitFor(() => expect(gets(s, '/api/admin/users?').some((c) => c.url.includes('q=nobody'))).toBe(true));
  });

  it('links to a user page that shows status, records and recent admin activity', async () => {
    serve('admin', (url) => {
      if (url === '/api/admin/users/user-1') return body({ user: { ...user(1), country: 'KE', tradingExperience: null }, subscriptions: [{ tier: 'premium', plan: 'Premium Monthly', status: 'active', periodEnd: '2027-01-01T00:00:00Z', source: 'admin_grant' }], restrictions: { muted: null, suspended: { reason: 'Fraud', expiresAt: null } }, counts: { payments: 2, purchases: 1, licenses: 1 }, recentActivity: [{ id: 'a1', action: 'user.role_changed', at: '2026-02-01T10:00:00Z' }] });
      return undefined;
    });
    renderAt('/admin/users/user-1');
    expect(await screen.findByRole('heading', { name: 'User 1' })).toBeInTheDocument();
    expect(screen.getByText(/granted by admin/)).toBeInTheDocument(); expect(screen.getByText('Fraud')).toBeInTheDocument(); expect(screen.getByText('Payments: 2')).toBeInTheDocument();
    expect(screen.getByText('user.role_changed')).toBeInTheDocument();
  });

  it('says when a user does not exist', async () => {
    serve('admin', (url) => (url.startsWith('/api/admin/users/') ? fail(404, 'NOT_FOUND', 'User not found') : undefined));
    renderAt('/admin/users/zzz');
    expect(await screen.findByText('User not found')).toBeInTheDocument();
  });
});

describe('permission-denied states', () => {
  it.each(['/admin/users', '/admin/users/user-1', '/admin/subscriptions', '/admin/purchases', '/admin/audit', '/admin/announcements'])('%s refuses members and moderators without calling the admin API', async (path) => {
    for (const role of ['free', 'moderator']) {
      const s = serve(role, () => undefined);
      const { unmount } = renderAt(path);
      expect(await screen.findByText(/does not have permission/i)).toBeInTheDocument();
      expect(s.calls.some((c) => c.url.startsWith('/api/admin'))).toBe(false);
      unmount();
    }
  });

  it('shows permission-denied if the server says 403', async () => {
    serve('admin', (url) => (url.startsWith('/api/admin/audit-logs') ? fail(403, 'FORBIDDEN', 'Forbidden') : undefined));
    renderAt('/admin/audit');
    expect(await screen.findByText(/does not have permission/i)).toBeInTheDocument();
  });
});

describe('subscriptions, purchases and audit log', () => {
  it('lists subscriptions with the derived status and filters on the server', async () => {
    const s = serve('admin', (url) => (url.startsWith('/api/admin/subscriptions') ? body({ total: 1, limit: 25, offset: 0, subscriptions: [{ id: 's1', user: { id: 'u1', email: 'a@x.co', name: 'Ann' }, tier: 'premium', plan: 'Premium Monthly', source: 'payment', status: url.includes('status=expired') ? 'expired' : 'grace', hasAccess: !url.includes('status=expired'), periodEnd: '2026-03-01T00:00:00Z', cancelAtPeriodEnd: false }] }) : undefined));
    renderAt('/admin/subscriptions');
    expect(await within(await screen.findByRole('table')).findByText('Renewal overdue')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'expired');
    expect(await within(screen.getByRole('table')).findByText('Expired')).toBeInTheDocument();
    expect(gets(s, '/api/admin/subscriptions').some((c) => c.url.includes('status=expired'))).toBe(true);
  });

  it('shows whether each purchase still allows downloads, and an empty state', async () => {
    serve('admin', (url) => {
      if (!url.startsWith('/api/admin/marketplace/purchases')) return undefined;
      if (url.includes('q=zzz')) return body({ total: 0, limit: 25, offset: 0, purchases: [] });
      const p = (id: string, over: object) => ({ id, status: 'completed', source: 'payment', amountMinor: 250000, currency: 'KES', createdAt: '2026-02-01T00:00:00Z', completedAt: null, entitled: true, revokedAt: null, revokeReason: null, user: { id: 'u1', email: 'a@x.co', name: 'Ann' }, product: { id: 'p1', name: 'Trend Rider' }, downloads: 2, lastDownloadAt: '2026-02-02T00:00:00Z', ...over });
      return body({ total: 2, limit: 25, offset: 0, purchases: [p('1', {}), p('2', { status: 'refunded', entitled: false, revokedAt: '2026-02-03T00:00:00Z', product: { id: 'p2', name: 'Old Bot' } })] });
    });
    renderAt('/admin/purchases');
    expect(await screen.findByText('Trend Rider')).toBeInTheDocument();
    expect(screen.getByText(/can download/)).toBeInTheDocument(); expect(screen.getByText(/access revoked/)).toBeInTheDocument();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search member or product' }), 'zzz{enter}');
    expect(await screen.findByText('No purchases match')).toBeInTheDocument();
  });

  it('shows the audit trail read-only, with details on demand and filters', async () => {
    const s = serve('admin', (url) => (url.startsWith('/api/admin/audit-logs') ? body({ total: 1, limit: 25, offset: 0, entries: [{ id: 'a1', action: 'user.role_changed', entityType: 'user', entityId: 'abcdef12-0000', at: '2026-02-01T10:00:00Z', actor: { id: 'ad', email: 'admin@x.co', name: 'Admin One' }, data: { from: 'free', to: 'moderator', apiToken: '[hidden]' } }] }) : undefined));
    renderAt('/admin/audit');
    expect(await screen.findByText('user.role_changed')).toBeInTheDocument();
    expect(screen.getByText('Admin One')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByLabelText('Details')).toHaveTextContent('"to": "moderator"');
    expect(screen.queryByRole('button', { name: /delete|edit/i })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Entity type'), 'user');
    await waitFor(() => expect(gets(s, '/api/admin/audit-logs').some((c) => c.url.includes('entityType=user'))).toBe(true));
  });
});

describe('announcements', () => {
  const list = (url: string) => (url.startsWith('/api/admin/announcements') ? body({ announcements: [{ id: 'n1', title: 'Maintenance', body: 'Tonight', important: true, recipients: 12, createdAt: '2026-02-01T10:00:00Z' }] }) : undefined);

  it('reviews before sending, sends once confirmed, and shows the recipient count', async () => {
    const s = serve('admin', (url, method) => (method === 'POST' && url === '/api/admin/announcements' ? { status: 201, body: { announcement: {}, recipients: 5 } } : list(url)));
    renderAt('/admin/announcements');
    expect(await screen.findByText('Maintenance')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Title'), 'New room'); await userEvent.type(screen.getByLabelText('Message'), 'Premium room is open');
    await userEvent.click(screen.getByRole('button', { name: 'Review announcement' }));
    expect(posts(s)).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Send announcement' }));
    await waitFor(() => expect(posts(s)[0]).toMatchObject({ url: '/api/admin/announcements', body: expect.objectContaining({ title: 'New room', body: 'Premium room is open', important: false, clientId: expect.any(String) }) }));
    expect(await screen.findByText('Announcement sent to 5 members.')).toBeInTheDocument();
  });

  it('sends nothing when cancelled or when the form is incomplete', async () => {
    const s = serve('admin', (url) => list(url));
    renderAt('/admin/announcements');
    await userEvent.click(await screen.findByRole('button', { name: 'Review announcement' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/add a title/i);
    await userEvent.type(screen.getByLabelText('Title'), 'Hello'); await userEvent.type(screen.getByLabelText('Message'), 'World');
    await userEvent.click(screen.getByRole('button', { name: 'Review announcement' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(posts(s)).toHaveLength(0);
  });
});

describe('responsive and design rules (stylesheet level; jsdom does no layout)', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/app.css'), 'utf8');
  const block = css.slice(css.indexOf('Admin dashboard (Prompt 6A)'));
  it('stacks filters and uses 44px touch targets on phones, scrolls wide data inside its own container, and has no animation', () => {
    expect(block).toMatch(/@media \(max-width: 700px\)[\s\S]*\.filter-bar \.input[\s\S]*flex: 1 1 100%/);
    expect(block).toMatch(/\.pager \.btn[^}]*min-height: 44px/);
    expect(block).toMatch(/\.audit-data[^}]*overflow-x: auto/);
    expect(block).not.toMatch(/transition|animation|@keyframes|box-shadow: 0 0 \d+px/);
  });
});
