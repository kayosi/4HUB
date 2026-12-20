import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { ACCOUNT_ITEMS, NAV_GROUPS, TOP_ITEMS, UPGRADE_ITEM, activeItem, visibleGroups } from '../components/layout/navConfig';

function start(role: 'free' | 'moderator' | 'admin', premium = false) {
  const calls: { url: string; method: string }[] = [];
  const me = { user: { id: '1', email: 'a@b.co', displayName: 'Ada Lovelace', role, createdAt: '2026-01-01', access: { tier: premium ? 'premium' : 'free', premium } } };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET' });
    const body = url.endsWith('/me') ? me : { notifications: [], unread: 3, hasMore: false, nextBefore: null, signals: [], resources: [], rooms: [], products: [], plans: [], purchases: [], total: 0, items: [] };
    return { ok: true, status: url.endsWith('/auth/logout') ? 204 : 200, json: async () => body } as Response;
  }));
  return calls;
}
const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
const sidebar = async () => within(await screen.findByRole('navigation', { name: 'Dashboard' }));
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe('navigation structure (data)', () => {
  const allItems = [...TOP_ITEMS, ...NAV_GROUPS.flatMap((g) => g.items), ...ACCOUNT_ITEMS, UPGRADE_ITEM];

  it('only links to routes that exist: no dead links or placeholder pages', () => {
    const app = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    for (const item of allItems) expect(app.includes(`path="${item.to}"`) || app.includes(`path="${item.to}/*"`), item.to).toBe(true); // a section may own its sub-routes (`/journal/*`)
  });

  it('keeps every destination the old sidebar had', () => {
    const had = ['/dashboard', '/journal', '/signals', '/rooms', '/marketplace', '/resources', '/notifications', '/saved', '/profile', '/settings', '/billing', '/pricing',
      '/staff/moderation', '/staff/rooms', '/admin', '/admin/analytics', '/admin/users', '/admin/subscriptions', '/admin/purchases', '/admin/announcements',
      '/admin/audit', '/admin/signals/new', '/admin/billing', '/admin/plans', '/admin/marketplace'];
    const have = new Set(allItems.map((i) => i.to));
    for (const to of had) expect(have.has(to), to).toBe(true);
  });

  it('shows staff and admin groups only to those roles (UX only; the API enforces access)', () => {
    expect(visibleGroups('free').map((g) => g.id)).toEqual(['trading', 'learning', 'community', 'marketplace']);
    expect(visibleGroups('moderator').map((g) => g.id)).toContain('staff');
    expect(visibleGroups('moderator').map((g) => g.id)).not.toContain('admin');
    expect(visibleGroups('admin').map((g) => g.id)).toEqual(expect.arrayContaining(['staff', 'admin']));
  });

  it('picks the most specific active item', () => {
    const items = [...ACCOUNT_ITEMS, ...NAV_GROUPS.flatMap((g) => g.items)];
    expect(activeItem('/notifications/preferences', items)?.to).toBe('/notifications/preferences');
    expect(activeItem('/signals/abc', items)?.to).toBe('/signals');
    expect(activeItem('/admin/users', items)?.to).toBe('/admin/users');
  });
});

describe('sidebar', () => {
  it('groups the destinations under headings, with a first-class Markets entry', async () => {
    start('free');
    renderAt('/dashboard');
    const nav = await sidebar();
    for (const g of ['Trading', 'Learning & Resources', 'Community', 'Marketplace']) expect(nav.getByRole('button', { name: g })).toBeInTheDocument();
    expect(nav.getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/dashboard');
    expect(nav.getByRole('link', { name: 'Markets' })).toHaveAttribute('href', '/markets');
    expect(nav.getByRole('link', { name: 'Resources' })).toHaveAttribute('href', '/resources');
    expect(nav.queryByRole('button', { name: 'Admin' })).not.toBeInTheDocument();
  });

  it('marks the current page, and only that page', async () => {
    start('free');
    renderAt('/signals');
    const nav = await sidebar();
    expect(nav.getByRole('link', { name: 'Signals' })).toHaveClass('active');
    expect(nav.getByRole('link', { name: 'Signals' })).toHaveAttribute('aria-current', 'page');
    expect(nav.getByRole('link', { name: 'Overview' })).not.toHaveClass('active');
  });

  it('collapses and expands a group, and a collapsed group opens again when you navigate into it', async () => {
    start('free');
    renderAt('/dashboard');
    const nav = await sidebar();
    const trading = nav.getByRole('button', { name: 'Trading' });
    expect(trading).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(trading);
    expect(trading).toHaveAttribute('aria-expanded', 'false');
    expect(nav.queryByRole('link', { name: 'Signals' })).not.toBeInTheDocument(); // out of the tab order and the accessibility tree
    await userEvent.click(trading);
    expect(nav.getByRole('link', { name: 'Signals' })).toBeInTheDocument();

    await userEvent.click(trading); // collapse again, then go to a page inside it from the overview's quick access
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Quick access' })).getByRole('link', { name: /Markets/ }));
    expect(await screen.findByRole('heading', { name: 'Markets', level: 1 })).toBeInTheDocument();
    const after = await sidebar(); // the sidebar is rebuilt when moving between layouts, so look it up again
    expect(after.getByRole('button', { name: 'Trading' })).toHaveAttribute('aria-expanded', 'true');
    expect(after.getByRole('link', { name: 'Markets' })).toHaveClass('active');
  });

  it('shows the unread count on Notifications with an accessible name', async () => {
    start('free');
    renderAt('/dashboard');
    expect(await (await sidebar()).findByRole('link', { name: 'Notifications (3 unread)' })).toBeInTheDocument();
  });

  it('gives administrators the admin group including Resources & training', async () => {
    start('admin', true);
    renderAt('/dashboard');
    const nav = await sidebar();
    expect(nav.getByRole('button', { name: 'Admin' })).toBeInTheDocument();
    expect(nav.getByRole('link', { name: 'Resources & training' })).toHaveAttribute('href', '/admin/resources');
    expect(nav.getByRole('link', { name: 'Marketplace listings' })).toHaveAttribute('href', '/admin/marketplace');
    expect(nav.getByRole('link', { name: 'Review moderation' })).toHaveAttribute('href', '/staff/reviews');
  });
});

describe('account area', () => {
  it('shows initials, name and status, and keeps the menu closed until asked', async () => {
    start('free');
    renderAt('/dashboard');
    const btn = await screen.findByRole('button', { name: /account menu/i });
    expect(btn).toHaveTextContent('AL');
    expect(btn).toHaveTextContent('Ada Lovelace');
    expect(btn).toHaveTextContent('Free member');
    expect(btn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: 'Billing' })).not.toBeInTheDocument();
  });

  it('lists profile, settings, notification preferences, billing and upgrade for a free member', async () => {
    start('free');
    renderAt('/dashboard');
    await userEvent.click(await screen.findByRole('button', { name: /account menu/i }));
    const menu = within(screen.getByRole('list', { name: 'Account' }));
    expect(menu.getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/profile');
    expect(menu.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
    expect(menu.getByRole('link', { name: 'Notification preferences' })).toHaveAttribute('href', '/notifications/preferences');
    expect(menu.getByRole('link', { name: 'Billing' })).toHaveAttribute('href', '/billing');
    expect(menu.getByRole('link', { name: 'Upgrade' })).toHaveAttribute('href', '/pricing');
  });

  it('shows Premium status and no Upgrade for premium members', async () => {
    start('free', true);
    renderAt('/dashboard');
    const btn = await screen.findByRole('button', { name: /account menu/i });
    expect(btn).toHaveTextContent('Premium member');
    await userEvent.click(btn);
    expect(screen.queryByRole('link', { name: 'Upgrade' })).not.toBeInTheDocument();
  });

  it('logs out through the existing endpoint and ends the session', async () => {
    const calls = start('free');
    renderAt('/dashboard');
    await userEvent.click(await screen.findByRole('button', { name: /account menu/i }));
    await userEvent.click(within(screen.getByRole('list', { name: 'Account' })).getByRole('button', { name: 'Sign out' }));
    expect(calls.some((c) => c.url.endsWith('/auth/logout') && c.method === 'POST')).toBe(true);
    // Same outcome as the header's Sign out: the guard sends a signed-out visitor to the sign-in page.
    expect(await screen.findByRole('heading', { level: 1, name: /sign in/i })).toBeInTheDocument();
  });
});

describe('mobile drawer and compact mode', () => {
  it('opens from the menu button, with the unread count, and closes on Escape', async () => {
    start('free');
    renderAt('/dashboard');
    const open = await screen.findByRole('button', { name: 'Dashboard menu (3 unread)' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(open);
    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Close dashboard menu' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(open).toHaveAttribute('aria-expanded', 'false');
    expect(open).toHaveFocus(); // focus goes back to where the person was
  });

  it('closes when a destination is chosen', async () => {
    start('free');
    renderAt('/dashboard');
    const open = await screen.findByRole('button', { name: /^Dashboard menu/ });
    await userEvent.click(open);
    await userEvent.click((await sidebar()).getByRole('link', { name: 'Saved' }));
    expect(await screen.findByRole('heading', { name: /saved/i, level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Dashboard menu/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('remembers the compact-sidebar choice', async () => {
    start('free');
    const first = renderAt('/dashboard');
    const toggle = await screen.findByRole('button', { name: 'Collapse sidebar' });
    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelector('.dash')).toHaveAttribute('data-compact', 'true');
    first.unmount();
    renderAt('/dashboard');
    expect(await screen.findByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
    expect(document.querySelector('.dash')).toHaveAttribute('data-compact', 'true');
  });
});
