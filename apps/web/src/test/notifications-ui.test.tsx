import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import type { AppNotification, NotificationCategory } from '../lib/notifications';

// ------------------------------------------------------------------------------------------------ harness
type Reply = { status?: number; body?: unknown };
type Call = { method: string; url: string; body?: Record<string, unknown> };
const fail = (status: number, code: string, message = 'x'): Reply => ({ status, body: { error: { code, message } } });
const CATS: NotificationCategory[] = ['signal', 'subscription', 'payment', 'community', 'announcement'];

let prefs = { newSignals: true, signalUpdates: true, announcements: false };
const account = (role: string) => ({ user: {
  id: 'u1', email: 'a@b.co', displayName: 'Ada', role, createdAt: '2026-01-01', country: null, tradingExperience: null, preferredAssets: [],
  notificationPrefs: { ...prefs }, access: { tier: 'free', premium: false }, restrictions: { muted: null },
} });

const note = (seq: number, over: Partial<AppNotification> = {}): AppNotification => ({
  id: `n${seq}`, seq, category: 'signal', type: 'signal.published', title: `Title ${seq}`, body: `Body ${seq}`, data: {},
  createdAt: new Date(Date.now() - (100 - seq) * 60_000).toISOString(), readAt: null, ...over,
});

interface Server {
  notes: AppNotification[]; calls: Call[]; unreadCountFails: boolean;
  /** Answers first; unanswered requests go to the built-in notification routes. */
  route?: (url: string, method: string, body?: Record<string, unknown>) => Reply | undefined;
}
const countsOf = (list: AppNotification[]) => {
  const byCategory = Object.fromEntries(CATS.map((c) => [c, list.filter((n) => n.category === c && n.readAt === null).length])) as Record<NotificationCategory, number>;
  return { unread: list.filter((n) => n.readAt === null).length, byCategory };
};

function start(role: string | null, notes: AppNotification[] = [], extra: Partial<Server> = {}) {
  const server: Server = { notes: [...notes], calls: [], unreadCountFails: false, ...extra };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : undefined;
    server.calls.push({ method, url, ...(body ? { body } : {}) });
    const r: Reply = (() => {
      const o = server.route?.(url, method, body);
      if (o) return o;
      if (url.endsWith('/api/me') && method === 'GET') return role ? { body: account(role) } : fail(401, 'UNAUTHENTICATED');
      if (url.endsWith('/api/me') && method === 'PATCH') { prefs = { ...prefs, ...(body?.notificationPrefs as typeof prefs) }; return { body: account(role ?? 'free') }; }
      if (url === '/api/auth/logout') return { status: 204, body: undefined };
      if (!url.startsWith('/api/notifications')) return fail(404, 'NOT_FOUND');
      if (url === '/api/notifications/unread-count') return server.unreadCountFails ? fail(500, 'INTERNAL') : { body: countsOf(server.notes) };
      if (url === '/api/notifications/read-all' && method === 'POST') {
        const cat = body?.category as string | undefined;
        let updated = 0;
        for (const n of server.notes) if (n.readAt === null && (!cat || n.category === cat)) { n.readAt = new Date().toISOString(); updated += 1; }
        return { body: { updated, ...countsOf(server.notes) } };
      }
      const read = url.match(/^\/api\/notifications\/([^/?]+)\/read$/);
      if (read && method === 'POST') {
        const n = server.notes.find((x) => x.id === read[1]);
        if (!n) return fail(404, 'NOT_FOUND', 'Notification not found');
        n.readAt ??= new Date().toISOString();
        return { body: { notification: n, ...countsOf(server.notes) } };
      }
      if (url.startsWith('/api/notifications?') && method === 'GET') {
        const q = new URLSearchParams(url.split('?')[1]);
        const limit = Number(q.get('limit') ?? 20);
        const before = Number(q.get('before') ?? Infinity);
        let list = server.notes.filter((n) => n.seq < before).sort((a, b) => b.seq - a.seq);
        if (q.get('category')) list = list.filter((n) => n.category === q.get('category'));
        if (q.get('unread') === 'true') list = list.filter((n) => n.readAt === null);
        const page = list.slice(0, limit);
        return { body: { notifications: page, hasMore: list.length > limit, nextBefore: list.length > limit ? page[page.length - 1]!.seq : null, ...countsOf(server.notes) } };
      }
      return fail(404, 'NOT_FOUND');
    })();
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.body } as Response;
  }));
  return server;
}
const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
const headerNav = () => screen.getByRole('navigation', { name: 'Main' });
/** The layout appears once the session check finishes, so wait for it before looking inside. */
const findHeaderNav = () => screen.findByRole('navigation', { name: 'Main' });
const sideNav = () => screen.getByRole('navigation', { name: 'Dashboard' });
const items = () => within(screen.getByRole('list', { name: /Notifications, newest first/ })).getAllByRole('listitem');
const posts = (s: Server) => s.calls.filter((c) => c.method === 'POST');

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); prefs = { newSignals: true, signalUpdates: true, announcements: false }; });

// ------------------------------------------------------------------------------------------------ the notification center
describe('notification center', () => {
  it('sends visitors to sign in', async () => {
    const s = start(null);
    renderAt('/notifications');
    expect(await screen.findByRole('heading', { name: /sign in|welcome back|sign in/i })).toBeInTheDocument();
    expect(s.calls.some((c) => c.url.startsWith('/api/notifications'))).toBe(false); // nothing is requested without a session
  });

  it.each(['free', 'moderator', 'admin'])('is available to a %s account', async (role) => {
    start(role, [note(1)]);
    renderAt('/notifications');
    expect(await screen.findByRole('heading', { name: 'Notifications' })).toBeInTheDocument();
    expect(await screen.findByText('Title 1')).toBeInTheDocument();
  });

  it('shows category, message and time, newest first', async () => {
    start('free', [
      note(1, { title: 'Oldest', category: 'signal' }),
      note(3, { title: 'Newest', category: 'payment', body: 'We received KES 1,500.00' }),
      note(2, { title: 'Middle', category: 'community' }),
    ]);
    renderAt('/notifications');
    await screen.findByText('Newest');
    const rows = items();
    expect(rows.map((r) => within(r).getByRole('heading').textContent)).toEqual(['Newest', 'Middle', 'Oldest']);
    const first = within(rows[0]!);
    expect(first.getByText('Payments')).toBeInTheDocument(); // the category label
    expect(first.getByText('We received KES 1,500.00')).toBeInTheDocument();
    const time = rows[0]!.querySelector('time')!;
    expect(time.getAttribute('datetime')).toBeTruthy();
    expect(time.textContent).toMatch(/ago|just now|\d/);
    expect(within(rows[1]!).getByText('Community')).toBeInTheDocument();
  });

  it('clearly separates unread from read, by label and not only by colour', async () => {
    start('free', [note(1, { title: 'Already read', readAt: '2026-01-01T00:00:00Z' }), note(2, { title: 'Not yet read' })]);
    renderAt('/notifications');
    await screen.findByText('Not yet read');
    const [unread, read] = items() as [HTMLElement, HTMLElement];
    expect(unread).toHaveAttribute('data-unread', 'true');
    expect(within(unread).getByText('Unread')).toBeInTheDocument();
    expect(within(unread).getByRole('button', { name: 'Mark "Not yet read" as read' })).toBeInTheDocument();
    expect(read).not.toHaveAttribute('data-unread');
    expect(within(read).queryByText('Unread')).not.toBeInTheDocument();
    expect(within(read).queryByRole('button', { name: /Mark .* as read/ })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 unread');
  });

  it('marks one notification read, updating the item, the heading count and the navigation badge', async () => {
    const s = start('free', [note(1, { title: 'First' }), note(2, { title: 'Second' })]);
    renderAt('/notifications');
    await screen.findByText('Second');
    expect(within(headerNav()).getByRole('link', { name: /Notifications \(2 unread\)/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark "Second" as read' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1 unread'));
    expect(posts(s)[0]).toMatchObject({ url: '/api/notifications/n2/read' });
    const [second, first] = items() as [HTMLElement, HTMLElement];
    expect(second).not.toHaveAttribute('data-unread');
    expect(first).toHaveAttribute('data-unread', 'true'); // the other one is untouched
    expect(within(headerNav()).getByRole('link', { name: /Notifications \(1 unread\)/ })).toBeInTheDocument();
  });

  it('keeps a notification unread and says so if marking it read fails', async () => {
    start('free', [note(1, { title: 'Stubborn' })], { route: (url, m) => (m === 'POST' ? fail(500, 'INTERNAL', 'Could not update that notification') : undefined) });
    renderAt('/notifications');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark "Stubborn" as read' }));
    expect(await screen.findByText('Could not update that notification')).toBeInTheDocument();
    expect(items()[0]).toHaveAttribute('data-unread', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('1 unread');
  });

  it('marks everything read in one action, and the action is then unavailable', async () => {
    const s = start('free', [note(1), note(2, { category: 'payment' }), note(3, { category: 'community' })]);
    renderAt('/notifications');
    await screen.findByText('Title 3');
    await userEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('You are all caught up.'));
    expect(posts(s)[0]).toMatchObject({ url: '/api/notifications/read-all', body: {} });
    expect(items().every((i) => !i.hasAttribute('data-unread'))).toBe(true);
    expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
    expect(within(headerNav()).getByRole('link', { name: 'Notifications' })).toBeInTheDocument(); // no badge left
  });

  it('marks only the chosen category when a category filter is active', async () => {
    const s = start('free', [note(1, { category: 'signal' }), note(2, { category: 'payment', title: 'Payment one' })]);
    renderAt('/notifications');
    await screen.findByText('Payment one');
    await userEvent.click(screen.getByRole('button', { name: /^Payments/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark all payments as read' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Mark all payments as read' }));
    await waitFor(() => expect(posts(s)[0]).toMatchObject({ url: '/api/notifications/read-all', body: { category: 'payment' } }));
    await userEvent.click(screen.getByRole('button', { name: 'All' }));
    await screen.findByText('Title 1');
    const byTitle = Object.fromEntries(items().map((i) => [within(i).getByRole('heading').textContent!, i.hasAttribute('data-unread')]));
    expect(byTitle).toEqual({ 'Payment one': false, 'Title 1': true });
  });

  it('shows a loading state, then an empty state for a member with no notifications', async () => {
    start('free', []);
    renderAt('/notifications');
    expect(await screen.findByText('No notifications yet')).toBeInTheDocument();
    expect(screen.getByText(/New signals, payments, subscription changes and community activity/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('You are all caught up.');
  });

  it('shows an error state and recovers on retry', async () => {
    let failing = true;
    start('free', [note(1, { title: 'Back again' })], { route: (url) => (url.startsWith('/api/notifications?') && failing ? fail(500, 'INTERNAL', 'Boom') : undefined) });
    renderAt('/notifications');
    expect(await screen.findByText('We couldn’t load this')).toBeInTheDocument();
    failing = false;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Back again')).toBeInTheDocument();
  });
});

// ------------------------------------------------------------------------------------------------ pagination and filters
describe('pagination and filters', () => {
  const many = (n: number, over: Partial<AppNotification> = {}) => Array.from({ length: n }, (_, i) => note(i + 1, over));

  it('loads a page at a time with a cursor, in order and without duplicates', async () => {
    const s = start('free', many(45));
    renderAt('/notifications');
    await screen.findByText('Title 45');
    expect(items()).toHaveLength(20);
    expect(s.calls.find((c) => c.url.startsWith('/api/notifications?'))!.url).toContain('limit=20');
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(items()).toHaveLength(40));
    expect(s.calls.some((c) => c.url.includes('before=26'))).toBe(true); // the cursor is the last item's seq
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(items()).toHaveLength(45));
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    const titles = items().map((i) => within(i).getByRole('heading').textContent);
    expect(titles).toEqual(Array.from({ length: 45 }, (_, i) => `Title ${45 - i}`));
  });

  it('shows an error if more cannot be loaded, keeps what is shown, and retries', async () => {
    let failing = false;
    start('free', many(30), { route: (url) => (url.includes('before=') && failing ? fail(500, 'INTERNAL', 'Could not load more') : undefined) });
    renderAt('/notifications');
    await screen.findByText('Title 30');
    failing = true;
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Could not load more')).toBeInTheDocument();
    expect(items()).toHaveLength(20);
    failing = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(items()).toHaveLength(30));
  });

  it('filters by category on the server and starts again from the first page', async () => {
    const s = start('free', [...many(25), note(100, { category: 'payment', title: 'A payment' })]);
    renderAt('/notifications');
    await screen.findByText('A payment');
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(items()).toHaveLength(26));
    await userEvent.click(screen.getByRole('button', { name: /^Payments/ }));
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(s.calls.some((c) => c.url.includes('category=payment') && !c.url.includes('before='))).toBe(true);
    expect(screen.getByRole('button', { name: /^Payments/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows only unread notifications on request, and an item leaves that view once read', async () => {
    const s = start('free', [note(1, { title: 'Seen', readAt: '2026-01-01T00:00:00Z' }), note(2, { title: 'New one' })]);
    renderAt('/notifications');
    await screen.findByText('Seen');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Unread only' }));
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(s.calls.some((c) => c.url.includes('unread=true'))).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Mark "New one" as read' }));
    expect(await screen.findByText('No unread notifications')).toBeInTheDocument();
  });

  it('explains an empty filter result differently from having nothing at all', async () => {
    start('free', [note(1)]);
    renderAt('/notifications');
    await screen.findByText('Title 1');
    await userEvent.click(screen.getByRole('button', { name: 'Announcements' }));
    expect(await screen.findByText('No announcements notifications')).toBeInTheDocument();
    expect(screen.getByText('Try a different filter to see more.')).toBeInTheDocument();
  });

  it('puts the unread count of each category on its filter button', async () => {
    start('free', [note(1), note(2), note(3, { category: 'payment' }), note(4, { category: 'community', readAt: '2026-01-01T00:00:00Z' })]);
    renderAt('/notifications');
    await screen.findByText('Title 3');
    expect(screen.getByRole('button', { name: 'Signals (2)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Payments (1)' })).toBeInTheDocument();
    // (the sidebar also has a "Community" group heading, so look inside the page itself)
    expect(within(screen.getByRole('main')).getByRole('button', { name: 'Community' })).toBeInTheDocument(); // none unread: no count
  });
});

// ------------------------------------------------------------------------------------------------ links
describe('where a notification leads', () => {
  it('links to the signal, payment, billing or room it is about, and not for plain announcements', async () => {
    start('free', [
      note(1, { title: 'Signal', category: 'signal', data: { signalId: 's-1' } }),
      note(2, { title: 'Payment', category: 'payment', data: { paymentId: 'p-1' } }),
      note(3, { title: 'Plan', category: 'subscription', data: { tier: 'premium' } }),
      note(4, { title: 'Room', category: 'community', data: { roomSlug: 'gold-talk' } }),
      note(5, { title: 'News', category: 'announcement', data: { announcementId: 'a-1' } }),
    ]);
    renderAt('/notifications');
    await screen.findByText('News');
    const link = (title: string) => within(items().find((i) => within(i).queryByRole('heading', { name: title }))!).queryByRole('link');
    expect(link('Signal')).toHaveAttribute('href', '/signals/s-1');
    expect(link('Payment')).toHaveAttribute('href', '/billing/payments/p-1');
    expect(link('Plan')).toHaveAttribute('href', '/billing');
    expect(link('Room')).toHaveAttribute('href', '/rooms/gold-talk');
    expect(link('News')).toBeNull();
  });

  it('marks a notification read when its link is followed', async () => {
    const s = start('free', [note(1, { title: 'Go', data: { signalId: 's-9' } })]);
    renderAt('/notifications');
    await userEvent.click(await screen.findByRole('link', { name: 'View signal' }));
    await waitFor(() => expect(posts(s).some((c) => c.url === '/api/notifications/n1/read')).toBe(true));
  });
});

// ------------------------------------------------------------------------------------------------ ownership
describe('ownership', () => {
  it('only ever talks to the notification endpoints for the signed-in user, never naming a user', async () => {
    const s = start('free', [note(1), note(2)]);
    renderAt('/notifications');
    await screen.findByText('Title 2');
    await userEvent.click(screen.getByRole('button', { name: 'Mark "Title 2" as read' }));
    await userEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(posts(s).length).toBeGreaterThanOrEqual(2));
    for (const c of s.calls.filter((x) => x.url.includes('/notifications'))) {
      expect(c.url.toLowerCase()).not.toMatch(/user/);
      expect(JSON.stringify(c.body ?? {}).toLowerCase()).not.toMatch(/user/);
    }
  });

  it('drops the count when the member signs out, so it can never be shown to the next person', async () => {
    start('free', [note(1), note(2)]);
    renderAt('/notifications');
    expect(await within(await findHeaderNav()).findByRole('link', { name: /Notifications \(2 unread\)/ })).toBeInTheDocument();
    await userEvent.click(within(headerNav()).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: /Notifications/ })).not.toBeInTheDocument());
  });
});

// ------------------------------------------------------------------------------------------------ navigation badge
describe('unread count in the navigation', () => {
  it('appears on the header, the mobile menu button and the sidebar, with an accessible name', async () => {
    start('free', [note(1), note(2), note(3)], {});
    renderAt('/dashboard');
    expect(await within(await findHeaderNav()).findByRole('link', { name: 'Notifications (3 unread)' })).toBeInTheDocument();
    expect(within(sideNav()).getByRole('link', { name: 'Notifications (3 unread)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Menu (3 unread)' })).toBeInTheDocument(); // visible on small screens, where the nav is collapsed
    expect(within(headerNav()).getByRole('link', { name: /Notifications/ }).querySelector('.nav-badge')).toHaveTextContent('3');
  });

  it('shows nothing when there is nothing unread, and caps very large counts', async () => {
    start('free', []);
    const first = renderAt('/dashboard');
    await screen.findByRole('heading', { level: 1 });
    expect(within(headerNav()).getByRole('link', { name: 'Notifications' }).querySelector('.nav-badge')).toBeNull();
    first.unmount();
    start('free', Array.from({ length: 150 }, (_, i) => note(i + 1)));
    renderAt('/dashboard');
    const link = await within(await findHeaderNav()).findByRole('link', { name: 'Notifications (150 unread)' });
    expect(link.querySelector('.nav-badge')).toHaveTextContent('99+');
  });

  it('is absent for visitors, who never trigger a notification request', async () => {
    const s = start(null);
    renderAt('/');
    expect((await screen.findAllByRole('link', { name: 'Sign in' })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /Notifications/ })).not.toBeInTheDocument();
    expect(s.calls.some((c) => c.url.includes('/notifications'))).toBe(false);
  });

  it('stays quiet when the count cannot be read: no badge, no error', async () => {
    const s = start('free', [note(1)], { unreadCountFails: true });
    renderAt('/dashboard');
    const nav = within(await findHeaderNav());
    await waitFor(() => expect(s.calls.some((c) => c.url === '/api/notifications/unread-count')).toBe(true)); // it did try, and failed
    expect(nav.getByRole('link', { name: 'Notifications' }).querySelector('.nav-badge')).toBeNull();
    expect(nav.queryByRole('alert')).not.toBeInTheDocument(); // the badge's failure is invisible; other parts of the page are not its concern
  });

  it('refreshes when the window regains focus', async () => {
    const s = start('free', [note(1)]);
    renderAt('/dashboard');
    await within(await findHeaderNav()).findByRole('link', { name: 'Notifications (1 unread)' });
    s.notes.push(note(2), note(3));
    act(() => { window.dispatchEvent(new Event('focus')); });
    expect(await within(await findHeaderNav()).findByRole('link', { name: 'Notifications (3 unread)' })).toBeInTheDocument();
  });

  it('refreshes on a timer while the tab is visible, and not while it is hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const s = start('free', [note(1)]);
    renderAt('/dashboard');
    await within(await findHeaderNav()).findByRole('link', { name: 'Notifications (1 unread)' });
    const reads = () => s.calls.filter((c) => c.url === '/api/notifications/unread-count').length;
    const before = reads();
    s.notes.push(note(2));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    await within(await findHeaderNav()).findByRole('link', { name: 'Notifications (2 unread)' });
    expect(reads()).toBeGreaterThan(before);

    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    const hiddenAt = reads();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(reads()).toBe(hiddenAt);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });
});

// ------------------------------------------------------------------------------------------------ preferences
describe('notification preferences', () => {
  it('shows the current choices and what cannot be switched off', async () => {
    start('free');
    renderAt('/notifications/preferences');
    expect(await screen.findByRole('heading', { name: 'Notification preferences' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'New signals' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Signal updates and results' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Announcements' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Announcements' })).toHaveAccessibleDescription(/Important notices.*are always sent/);
    const always = screen.getByRole('heading', { name: 'Always on' }).closest('section, div')!;
    for (const label of ['Payments', 'Subscription', 'Community']) expect(within(always as HTMLElement).getByText(label)).toBeInTheDocument();
    expect(screen.getAllByText('Always on').length).toBeGreaterThanOrEqual(4); // the heading and one badge per fixed kind
    expect(screen.queryByRole('checkbox', { name: /Payments|Subscription|Community/ })).not.toBeInTheDocument(); // not switchable
  });

  it('saves only the preferences, and the server\'s answer becomes the new state', async () => {
    const s = start('free');
    renderAt('/notifications/preferences');
    const save = await screen.findByRole('button', { name: 'Save preferences' });
    expect(save).toBeDisabled(); // nothing changed yet
    await userEvent.click(screen.getByRole('checkbox', { name: 'Announcements' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'New signals' }));
    expect(save).toBeEnabled();
    await userEvent.click(save);
    expect(await screen.findByText(/Preferences saved/)).toBeInTheDocument();
    const patch = s.calls.find((c) => c.method === 'PATCH')!;
    expect(patch).toMatchObject({ url: '/api/me', body: { notificationPrefs: { newSignals: false, signalUpdates: true, announcements: true } } });
    expect(Object.keys(patch.body!)).toEqual(['notificationPrefs']); // never touches the rest of the profile
    expect(screen.getByRole('checkbox', { name: 'Announcements' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'New signals' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeDisabled(); // saved: nothing pending
  });

  it('keeps the member\'s choices and says so when saving fails', async () => {
    start('free', [], { route: (url, m) => (url.endsWith('/api/me') && m === 'PATCH' ? fail(500, 'INTERNAL', 'Could not save right now') : undefined) });
    renderAt('/notifications/preferences');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Announcements' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save preferences' }));
    expect(await screen.findByText(/Could not save right now/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Announcements' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeEnabled(); // can try again
  });

  it('lets the member discard unsaved changes', async () => {
    const s = start('free');
    renderAt('/notifications/preferences');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Signal updates and results' }));
    await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.getByRole('checkbox', { name: 'Signal updates and results' })).toBeChecked();
    expect(s.calls.some((c) => c.method === 'PATCH')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Discard changes' })).not.toBeInTheDocument();
  });

  it('is reachable from the notification center, and needs a signed-in member', async () => {
    start('free', [note(1)]);
    const first = renderAt('/notifications');
    await userEvent.click(await screen.findByRole('link', { name: 'Preferences' }));
    expect(await screen.findByRole('heading', { name: 'Notification preferences' })).toBeInTheDocument();
    first.unmount();
    start(null);
    renderAt('/notifications/preferences');
    expect(await screen.findByRole('heading', { name: /sign in|welcome back|sign in/i })).toBeInTheDocument();
  });

  it('replaces the old checkboxes on the profile with a link, and the profile no longer sends preferences', async () => {
    const s = start('free');
    renderAt('/profile');
    expect(await screen.findByRole('heading', { name: 'Profile' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'notification preferences' })).toHaveAttribute('href', '/notifications/preferences');
    expect(screen.queryByText(/later release/i)).not.toBeInTheDocument(); // the stale "coming later" note is gone
    await userEvent.clear(screen.getByLabelText('Name'));
    await userEvent.type(screen.getByLabelText('Name'), 'Ada L');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(s.calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(s.calls.find((c) => c.method === 'PATCH')!.body).not.toHaveProperty('notificationPrefs');
  });
});

// ------------------------------------------------------------------------------------------------ responsive layout contract
// jsdom does not lay anything out, so the responsive behaviour is checked where it lives: the stylesheet.
describe('responsive layout and motion', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/app.css'), 'utf8');
  const rules = (query: string) => {
    const start = css.indexOf(query);
    if (start < 0) return '';
    let depth = 0; let i = css.indexOf('{', start);
    const from = i;
    for (; i < css.length; i++) { if (css[i] === '{') depth++; else if (css[i] === '}' && --depth === 0) break; }
    return css.slice(from, i);
  };
  const rule = (selector: string) => css.match(new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[2] ?? '';

  it('stacks each notification and gives touch targets at least 44px on phones', () => {
    const phone = rules('@media (max-width: 640px) {\n  .notif {');
    expect(phone).toMatch(/\.notif\s*\{\s*flex-direction:\s*column/);
    expect(phone).toMatch(/\.notif-actions \.btn[^}]*min-height:\s*44px/);
    expect(phone).toMatch(/\.notif-filters \.btn[^}]*min-height:\s*44px/);
  });

  it('lets the category filters scroll sideways instead of widening the page, and wraps long text', () => {
    expect(rule('.notif-filters')).toMatch(/overflow-x:\s*auto/);
    expect(rule('.notif-filters')).toMatch(/max-width:\s*100%/);
    expect(rule('.notif-title')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule('.notif-body')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule('.notif-main')).toMatch(/min-width:\s*0/);
  });

  it('shows the bell alone on wide headers and with its label in the mobile menu', () => {
    expect(rule('.nav-text')).toMatch(/clip:\s*rect\(0 0 0 0\)/);
    expect(rules('@media (max-width: 1099px) {\n  .nav-text')).toMatch(/\.nav-text\s*\{[^}]*position:\s*static/);
  });

  it('uses only existing design tokens for the new colours', () => {
    const block = css.slice(css.indexOf('/* Notifications */'));
    const colours = block.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(colours).toEqual([]);
  });

  it('adds no animation or transition to the notification interface', () => {
    const block = css.slice(css.indexOf('/* Notifications */'));
    expect(block).not.toMatch(/animation|transition|@keyframes/);
  });
});
