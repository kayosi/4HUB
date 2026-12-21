import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';

const signal = { id: 's1', asset: 'EURUSD', direction: 'buy', timeframe: 'H1', status: 'active', result: null, locked: true, createdAt: '2026-01-01T00:00:00Z' };
const DATA: Record<string, unknown> = {
  '/signals': { signals: [signal], hasMore: false },
  '/resources': { resources: [{ id: 'r1', title: 'Reading candlesticks', description: null, youtubeId: 'dQw4w9WgXcQ', createdAt: '2026-01-01' }] },
  '/rooms': { rooms: [{ id: 'g1', slug: 'general', name: 'General floor', description: '', category: 'general_discussion', access: 'public', locked: false }, { id: 'p1', slug: 'inner', name: 'Inner circle', description: '', category: 'premium_community', access: 'premium', locked: true }] },
  '/marketplace/products': { products: [{ id: 'm1', slug: 'trend-rider', name: 'Trend Rider', summary: 'A trend-following EA', platform: 'mt5', kind: 'expert_advisor', category: 'trend', version: '1.0', publisher: '4HUB', pricing: 'paid', isFree: false, priceMinor: 500000, currency: 'KES', availability: 'available', status: 'published', publishedAt: null, cover: null }], total: 1, limit: 3, offset: 0, hasMore: false, currency: 'KES' },
  '/billing/plans': { plans: [{ id: 'pl1', code: 'premium_monthly', name: 'Premium Monthly', description: '', tier: 'premium', priceMinor: 250000, currency: 'KES', durationDays: 30, features: ['Full signal details'], isActive: true, sortOrder: 1 }], providers: [] },
};

function start(opts: { data?: boolean; signedIn?: boolean } = {}) {
  const { data = true, signedIn = false } = opts;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = url.replace(/^\/api/, '').split('?')[0]!;
    if (path === '/me') return signedIn
      ? ({ ok: true, status: 200, json: async () => ({ user: { id: '1', email: 'a@b.co', displayName: 'Ada', role: 'free', createdAt: '2026-01-01', access: { tier: 'free', premium: false } } }) } as Response)
      : ({ ok: false, status: 401, json: async () => ({ error: { code: 'UNAUTHENTICATED', message: 'x' } }) } as Response);
    if (data && path in DATA) return { ok: true, status: 200, json: async () => DATA[path] } as Response;
    return { ok: false, status: data ? 404 : 500, json: async () => ({ error: { code: 'X', message: 'nope' } }) } as Response;
  }));
}
// Hold the chart back (as it is until scrolled into view), so these tests make no TradingView request.
const hold = () => vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
const renderHome = () => render(<MemoryRouter initialEntries={['/']}><AuthProvider><App /></AuthProvider></MemoryRouter>);
afterEach(() => { vi.unstubAllGlobals(); document.querySelectorAll('script[data-tradingview-widget]').forEach((s) => s.remove()); });

describe('homepage for visitors', () => {
  it('leads with what 4HUB is and offers account creation and exploring', async () => {
    hold(); start();
    renderHome();
    expect(await screen.findByRole('heading', { level: 1, name: /one platform for the way you trade/i })).toBeInTheDocument();
    const hero = within(screen.getByRole('region', { name: /one platform for the way you trade/i }));
    expect(hero.getByRole('link', { name: 'Create free account' })).toHaveAttribute('href', '/register');
    expect(hero.getByRole('link', { name: 'Explore the platform' })).toHaveAttribute('href', '#platform');
    expect(hero.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  });

  it('has the sections for the real offering, each linking to a real page', async () => {
    hold(); start();
    renderHome();
    await screen.findByRole('heading', { level: 1 });
    const main = within(screen.getByRole('main'));
    for (const [name, href] of [['Browse signals', '/signals'], ['See the track record', '/performance'], ['Open Markets', '/markets'], ['Browse resources', '/resources'],
      ['View rooms', '/rooms'], ['Browse the marketplace', '/marketplace'], ['Compare plans', '/pricing']] as const) {
      expect(main.getByRole('link', { name }), name).toHaveAttribute('href', href);
    }
    for (const id of ['signals', 'markets', 'resources', 'community', 'marketplace', 'membership', 'how']) expect(document.getElementById(id), id).not.toBeNull();
    // The in-page links in the overview point at sections that exist.
    for (const a of document.querySelectorAll<HTMLAnchorElement>('.lp-pillar')) expect(document.getElementById(a.getAttribute('href')!.slice(1))).not.toBeNull();
  });

  it('shows real content from the API: a locked signal preview, resources, rooms, products and plans', async () => {
    hold(); start();
    renderHome();
    expect(await screen.findByRole('link', { name: 'EURUSD' })).toBeInTheDocument();
    expect(screen.getByText('Premium signal')).toBeInTheDocument(); // the locked panel, not signal details
    expect(await screen.findByText('Reading candlesticks')).toBeInTheDocument();
    const rooms = within(await screen.findByRole('list', { name: 'Community rooms' }));
    expect(rooms.getByText('General floor')).toBeInTheDocument();
    expect(rooms.getByText('Inner circle')).toBeInTheDocument();
    expect(rooms.getByText('Premium')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Trend Rider' })).toHaveAttribute('href', '/marketplace/trend-rider');
    const plans = within(await screen.findByRole('list', { name: 'Membership plans' }));
    expect(plans.getByText('Premium Monthly')).toBeInTheDocument();
    expect(plans.getByText('Full signal details')).toBeInTheDocument();
  });

  it('invents nothing when the API has nothing to show: sections keep their text and links, lists are absent', async () => {
    hold(); start({ data: false });
    renderHome();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('list', { name: 'Community rooms' })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Marketplace products' })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Membership plans' })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Available resources' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Browse the marketplace' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument(); // a failed preview is not an error banner on a marketing page
  });

  it('makes no performance claims, testimonials or guarantees', async () => {
    hold(); start();
    renderHome();
    await screen.findByRole('heading', { level: 1 });
    const text = screen.getByRole('main').textContent ?? '';
    expect(text).not.toMatch(/guarantee(d)? (profit|return)|risk[- ]free|\b\d{2,3}\s?% (win|accuracy|success)|testimonial|✓ verified/i);
    expect(text).toMatch(/does not place trades|nothing on 4HUB is a guarantee/i);
  });

  it('does not contact TradingView until the chart is scrolled into view', async () => {
    hold(); start();
    renderHome();
    await screen.findByRole('heading', { level: 1 });
    await vi.waitFor(() => expect(screen.getByText(/chart loads when you scroll here/i)).toBeInTheDocument());
    expect(document.querySelector('script[data-tradingview-widget]')).toBeNull();
  });
});

describe('homepage for a signed-in member', () => {
  it('offers the dashboard instead of registration', async () => {
    hold(); start({ signedIn: true });
    renderHome();
    expect((await screen.findAllByRole('link', { name: 'Go to your dashboard' })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: 'Create free account' })).not.toBeInTheDocument();
  });
});

describe('the code behind the homepage', () => {
  it('uses only images that exist in the repository (no remote or stock images)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/pages/Landing.tsx'), 'utf8');
    expect(src).not.toMatch(/https?:\/\/[^'"\s]+\.(png|jpe?g|webp|gif|svg)/i);
    expect(src).not.toMatch(/unsplash|pexels|placeholder/i);
  });
});
