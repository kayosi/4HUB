import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fail, renderAt, start, type Reply, type Server } from './marketplace-harness';
import { checkRange, presetRange, utcToday } from '../lib/analytics';

afterEach(() => vi.unstubAllGlobals());
const body = (b: unknown): Reply => ({ body: b });
const serve = (role: string | null, route: Server['route']) => start(role, { route });
const reports = (s: { calls: { method: string; url: string }[] }, kind: string) => s.calls.filter((c) => c.method === 'GET' && c.url.startsWith(`/api/admin/analytics/${kind}`));
const defs = [{ key: 'gross', label: 'Gross revenue', definition: 'Verified successful payments only.' }];
const base = { range: { from: '2026-03-01', to: '2026-03-03', days: 3, interval: 'day', timezone: 'UTC' }, generatedAt: '2026-03-04T00:00:00Z', note: 'All dates are UTC calendar days.', definitions: defs };
const b = (bucket: string) => ({ bucket, start: `${bucket}T00:00:00Z`, end: `${bucket}T23:59:59Z` });
const days = ['2026-03-01', '2026-03-02', '2026-03-03'];

const users = { ...base, total: 42, newUsers: 5, registrations: days.map((d, i) => ({ ...b(d), newUsers: i })), roles: [{ role: 'free', users: 40 }, { role: 'moderator', users: 1 }, { role: 'admin', users: 1 }], membership: { withAccess: 9, withoutAccess: 33 },
  active: { asOf: '2026-03-04T00:00:00Z', sources: ['room_messages'], windows: [{ windowDays: 1, users: 3, shareOfRegistered: 3 / 42 }, { windowDays: 7, users: 10, shareOfRegistered: 10 / 42 }, { windowDays: 30, users: 20, shareOfRegistered: 20 / 42 }] } };
const revenue = (over: object = {}) => ({ ...base,
  totals: [{ currency: 'KES', grossMinor: 1800000, refundedMinor: 250000, netMinor: 1550000, payments: 3, refundedPayments: 2 }],
  byProvider: [{ currency: 'KES', provider: 'mock', grossMinor: 1800000, refundedMinor: 250000, netMinor: 1550000, payments: 3 }],
  bySource: [{ currency: 'KES', kind: 'plan', grossMinor: 1550000, refundedMinor: 250000, netMinor: 1300000, payments: 2 }, { currency: 'KES', kind: 'product', grossMinor: 250000, refundedMinor: 0, netMinor: 250000, payments: 1 }],
  series: [{ currency: 'KES', points: days.map((d, i) => ({ ...b(d), grossMinor: i * 100, refundedMinor: 0, netMinor: i * 100, payments: i })) }],
  attempts: { succeeded: 3, failed: 1, cancelled: 0, pending: 1, started: 5 },
  subscriptions: { new: 2, series: days.map((d) => ({ ...b(d), paid: 1, granted: 0 })), states: { active: 2, grace: 1, expired: 0, cancelled: 1, withAccess: 3 }, plans: [{ planCode: 'premium_monthly', planName: 'Premium Monthly', subscribers: 3 }] }, ...over });
const counts = { eligible: 4, win: 2, loss: 1, breakeven: 0, unscored: 0, open: 1, cancelled: 0, expired: 0, completed: 3, scored: 3, winRate: 66.7, sufficient: false };
const signals = (over: object = {}) => ({ ...base, filters: {}, methodology: { minScored: 10 }, summary: { ...counts, plannedRR: { value: 2, n: 4 }, realizedR: { value: 0.5, n: 3, unavailable: 0 }, inconsistent: 0, corrected: 0 },
  series: days.map((d) => ({ ...b(d), published: 1, wins: 1, losses: 0, breakeven: 0, unscored: 0, open: 0, cancelled: 0, expired: 0 })),
  byAsset: [{ key: 'XAUUSD', ...counts }], byDirection: [], byVisibility: [], unavailable: [{ metric: 'strategy', reason: 'Signals are not tagged with a strategy.' }], ...over });

const router = (extra: Server['route'] = () => undefined): Server['route'] => (url, method, bodyIn) => {
  if (url.startsWith('/api/admin/analytics/users')) return body(users);
  if (url.startsWith('/api/admin/analytics/revenue')) return body(revenue());
  if (url.startsWith('/api/admin/analytics/signals')) return body(signals());
  return extra(url, method, bodyIn);
};

describe('analytics page: access', () => {
  it.each(['free', 'moderator'])('refuses %s accounts without calling any analytics endpoint', async (role) => {
    const s = serve(role, () => undefined);
    renderAt('/admin/analytics');
    expect(await screen.findByText(/does not have permission/i)).toBeInTheDocument();
    expect(s.calls.some((c) => c.url.startsWith('/api/admin'))).toBe(false);
  });
  it('shows permission denied when the server answers 403', async () => {
    serve('admin', (url) => (url.startsWith('/api/admin/analytics') ? fail(403, 'FORBIDDEN', 'Forbidden') : undefined));
    renderAt('/admin/analytics');
    expect(await screen.findByText(/does not have permission/i)).toBeInTheDocument();
  });
  it('is reachable from the dashboard hub and the sidebar', async () => {
    serve('admin', (url) => (url.startsWith('/api/admin/overview') ? body({ usersByRole: {} }) : url.startsWith('/api/admin/users') ? body({ users: [], total: 0 }) : undefined));
    renderAt('/admin');
    const link = await screen.findByRole('link', { name: 'View analytics' });
    expect(link.getAttribute('href')).toBe('/admin/analytics');
    expect(screen.getByRole('link', { name: 'Analytics' }).getAttribute('href')).toBe('/admin/analytics'); // sidebar
  });
});

describe('analytics page: users tab', () => {
  it('requests the default 30-day UTC range and shows each metric with its caveat and a chart table alternative', async () => {
    const s = serve('admin', router());
    renderAt('/admin/analytics');
    expect(await screen.findByText('42')).toBeInTheDocument();
    const want = presetRange(30);
    const call = reports(s, 'users')[0]!;
    expect(call.url).toBe(`/api/admin/analytics/users?from=${want.from}&to=${want.to}`);
    expect(screen.getByText('Registered users')).toBeInTheDocument();
    expect(screen.getByText('New registrations', { selector: 'h3' })).toBeInTheDocument();
    expect(screen.getByText(/lower bound/i)).toBeInTheDocument();
    expect(screen.getByText('Last 24 hours')).toBeInTheDocument(); expect(screen.getByText('7.1% of registered users')).toBeInTheDocument();
    const fig = screen.getByRole('figure', { name: 'New registrations' });
    expect(within(fig).getByRole('img').getAttribute('aria-label')).toMatch(/3 periods, total 3/);
    await userEvent.click(within(fig).getByText('View as table'));
    expect(within(fig).getByRole('table')).toBeInTheDocument();
    await userEvent.click(screen.getByText('How these numbers are calculated'));
    expect(screen.getByText('Verified successful payments only.')).toBeInTheDocument();
  });

  it('says plainly when nothing was recorded, instead of drawing an empty chart', async () => {
    serve('admin', (url) => (url.startsWith('/api/admin/analytics/users') ? body({ ...users, newUsers: 0, registrations: days.map((d) => ({ ...b(d), newUsers: 0 })) }) : undefined));
    renderAt('/admin/analytics');
    expect(await screen.findByText('No records in this period.')).toBeInTheDocument();
  });

  it('shows an error with retry', async () => {
    let n = 0;
    serve('admin', (url) => (url.startsWith('/api/admin/analytics/users') ? (n++ === 0 ? fail(500, 'INTERNAL', 'x') : body(users)) : undefined));
    renderAt('/admin/analytics');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('42')).toBeInTheDocument();
  });
});

describe('analytics page: date range', () => {
  it('validates before requesting, and quick ranges and custom ranges request exact UTC days', async () => {
    const s = serve('admin', router());
    renderAt('/admin/analytics');
    await screen.findByText('42');
    const from = screen.getByLabelText('From'); const to = screen.getByLabelText('To');
    await userEvent.clear(from); await userEvent.type(from, '2026-03-10');
    await userEvent.clear(to); await userEvent.type(to, '2026-03-01');
    expect(await screen.findByRole('alert')).toHaveTextContent('start date must not be after the end date');
    expect(screen.getByRole('button', { name: 'Apply range' })).toBeDisabled();
    await userEvent.clear(to); await userEvent.type(to, '2999-01-01');
    expect(screen.getByRole('alert')).toHaveTextContent('cannot be in the future');
    await userEvent.clear(from); await userEvent.type(from, '2020-01-01'); await userEvent.clear(to); await userEvent.type(to, utcToday());
    expect(screen.getByRole('alert')).toHaveTextContent('at most 366 days');
    expect(reports(s, 'users')).toHaveLength(1); // nothing was sent for the invalid ranges
    await userEvent.clear(from); await userEvent.type(from, '2026-03-01'); await userEvent.clear(to); await userEvent.type(to, '2026-03-31');
    await userEvent.click(screen.getByRole('button', { name: 'Apply range' }));
    await waitFor(() => expect(reports(s, 'users').some((c) => c.url.endsWith('?from=2026-03-01&to=2026-03-31'))).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    const w = presetRange(7);
    await waitFor(() => expect(reports(s, 'users').some((c) => c.url.endsWith(`?from=${w.from}&to=${w.to}`))).toBe(true));
  });

  it('checkRange mirrors the server rules at their edges', () => {
    const now = new Date('2026-04-15T12:00:00Z');
    expect(checkRange('2026-04-15', '2026-04-15', now)).toBeNull();
    expect(checkRange('2025-04-15', '2026-04-15', now)).toBeNull(); // exactly 366 days
    expect(checkRange('2025-04-14', '2026-04-15', now)).toMatch(/at most 366/);
    expect(checkRange('2026-04-15', '2026-04-16', now)).toMatch(/future/);
    expect(checkRange('', '2026-04-15', now)).toMatch(/Choose a start/);
  });
});

describe('analytics page: revenue tab', () => {
  it('shows gross, refunds and net per currency, labels failed and pending as not revenue, and lists methods and sources', async () => {
    serve('admin', router());
    renderAt('/admin/analytics?tab=revenue');
    const group = await screen.findByLabelText('Revenue in KES');
    expect(within(group).getByText(/18,000/)).toBeInTheDocument(); expect(within(group).getByText(/2,500/)).toBeInTheDocument(); expect(within(group).getByText(/15,500/)).toBeInTheDocument();
    expect(within(group).getByText('2 payments refunded')).toBeInTheDocument();
    expect(screen.getAllByText('Not revenue').length).toBe(2);
    expect(screen.getByText('Not revenue until verified')).toBeInTheDocument();
    expect(screen.getByText('Marketplace products')).toBeInTheDocument(); expect(screen.getByText('Subscription plans')).toBeInTheDocument(); expect(screen.getByText('mock')).toBeInTheDocument();
    expect(screen.getByText('In grace period')).toBeInTheDocument();
    expect(screen.getByText(/First-time subscriptions; renewals are not new/)).toBeInTheDocument();
  });
  it('has an explicit empty state when no payment was verified', async () => {
    serve('admin', (url) => (url.startsWith('/api/admin/analytics/revenue') ? body(revenue({ totals: [], byProvider: [], bySource: [], series: [] })) : undefined));
    renderAt('/admin/analytics?tab=revenue');
    expect(await screen.findByText('No revenue in this period')).toBeInTheDocument();
    expect(screen.getByText(/Pending and failed payments are never counted/)).toBeInTheDocument();
  });
});

describe('analytics page: signals tab', () => {
  it('withholds the win rate until there are enough scored signals, and says what is unavailable', async () => {
    serve('admin', router());
    renderAt('/admin/analytics?tab=signals');
    expect(await screen.findByText('Not enough data', { selector: '.stat' })).toBeInTheDocument();
    expect(screen.getByText('3 of 10 scored signals needed')).toBeInTheDocument();
    expect(screen.queryByText('66.7%')).not.toBeInTheDocument();
    expect(screen.getByText(/Not available: strategy/)).toBeInTheDocument();
  });
  it('shows the win rate once the methodology says the sample is sufficient, and sends filters to the server', async () => {
    const s = serve('admin', (url) => (url.startsWith('/api/admin/analytics/signals') ? body(signals({ summary: { ...signals().summary, ...counts, sufficient: true, scored: 14 } })) : undefined));
    renderAt('/admin/analytics?tab=signals');
    expect(await screen.findByText('66.7%', { selector: '.stat' })).toBeInTheDocument();
    expect(screen.getByText('Of 14 scored signals')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Direction'), 'sell');
    await waitFor(() => expect(reports(s, 'signals').some((c) => c.url.includes('direction=sell'))).toBe(true));
    await userEvent.type(screen.getByLabelText('Instrument'), 'eurusd');
    await userEvent.click(screen.getByRole('button', { name: 'Apply instrument' }));
    await waitFor(() => expect(reports(s, 'signals').some((c) => c.url.includes('asset=EURUSD'))).toBe(true));
  });
});

describe('analytics page: marketplace and community tabs', () => {
  it('keeps paid purchases and free acquisitions apart and shows popularity with ratings', async () => {
    serve('admin', (url) => (url.startsWith('/api/admin/analytics/marketplace') ? body({ ...base, products: { byStatus: { published: 3, draft: 1 }, publishedInRange: 1 },
      acquisitions: { paid: 2, free: 1, refunded: 1, series: days.map((d) => ({ ...b(d), paid: 1, free: 0, refunded: 0 })) }, downloads: { total: 2, uniqueDownloaders: 2, series: days.map((d) => ({ ...b(d), downloads: 1 })) },
      popularity: [{ productId: 'p1', name: 'Alpha Bot', paid: 2, free: 0, acquisitions: 2, downloads: 1, rating: { avg: 4, n: 1 } }, { productId: 'p2', name: 'Beta Bot', paid: 0, free: 1, acquisitions: 1, downloads: 1, rating: { avg: null, n: 0 } }],
      reviews: { counted: 1, average: 4, newInRange: 1, distribution: [5, 4, 3, 2, 1].map((r) => ({ rating: r, reviews: r === 4 ? 1 : 0 })) } }) : undefined));
    renderAt('/admin/analytics?tab=marketplace');
    expect(await screen.findByText('Paid purchases')).toBeInTheDocument();
    expect(screen.getByText('Free acquisitions')).toBeInTheDocument(); expect(screen.getByText('1 refunded')).toBeInTheDocument();
    const row = screen.getByRole('row', { name: /Alpha Bot/ }); expect(within(row).getByText('4 (1)')).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Beta Bot/ })).toHaveTextContent('No reviews');
  });
  it('shows community activity, busiest rooms and moderation with the posting-only caveat', async () => {
    serve('admin', (url) => (url.startsWith('/api/admin/analytics/community') ? body({ ...base, rooms: { active: 2, archived: 1, busiest: [{ roomId: 'r1', name: 'Gold Room', messages: 12, posters: 4 }] },
      messages: { total: 12, removedOrHidden: 1, participants: 4, series: days.map((d) => ({ ...b(d), messages: 4, participants: 2 })) },
      moderation: { reportsFiled: 2, filedByStatus: { open: 1 }, byReason: { spam: 1, hate_speech: 1 }, openNow: 1, closedInRange: { dismissed: 1 }, restrictionsIssued: { muted: 1 }, messagesHidden: 1, series: days.map((d) => ({ ...b(d), reports: 0 })) } }) : undefined));
    renderAt('/admin/analytics?tab=community');
    expect(await screen.findByText('Gold Room')).toBeInTheDocument();
    expect(screen.getByText('People who posted; reading is not recorded')).toBeInTheDocument();
    expect(screen.getByText('hate speech')).toBeInTheDocument();
    expect(screen.getByText('1 open right now')).toBeInTheDocument();
  });
});

describe('analytics layout and design rules (stylesheet level; jsdom does no layout)', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/app.css'), 'utf8');
  const block = css.slice(css.indexOf('Analytics (Prompt 6B)'));
  it('scrolls tabs and wide charts inside their own boxes, stacks the range form on phones, and uses no animation or glow', () => {
    expect(block).toMatch(/\.tabs-row[^}]*overflow-x: auto/);
    expect(block).toMatch(/\.chart-scroll[^}]*overflow-x: auto/);
    expect(block).toMatch(/@media \(max-width: 700px\)[\s\S]*\.range-bar \.field[^}]*flex: 1 1 100%/);
    expect(block).toMatch(/\.tabs-row button[^}]*min-height: 44px/);
    expect(block).not.toMatch(/transition|animation|@keyframes|box-shadow|gradient/);
  });
});
