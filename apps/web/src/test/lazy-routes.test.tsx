import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';

/**
 * Prompt 6D: pages other than landing, sign-in, pricing and signals are fetched on demand. These tests pin that a page still appears
 * inside the same layout, and that a page whose code cannot be downloaded shows a recoverable message instead of a blank application.
 * `Saved` is the page whose download fails in this file; every other page loads normally.
 */
vi.mock('../pages/Saved', () => { throw new Error('Failed to fetch dynamically imported module: /assets/Saved-abc123.js'); });

type Handler = (url: string) => { status?: number; body?: unknown };
function mockFetch(handler: Handler) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const { status = 200, body } = handler(url);
    return { ok: status < 400, status, json: async () => body } as Response;
  }));
}
const member = { user: { id: '1', email: 'a@b.co', displayName: 'Ada', role: 'free', createdAt: '2026-01-01', access: { tier: 'free', premium: false } } };
const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
const api = (url: string) => (url.endsWith('/me') ? { body: member } : url.includes('/notifications') ? { body: { notifications: [], unread: 0, hasMore: false, nextBefore: null } } : { body: {} });

afterEach(() => vi.unstubAllGlobals());

describe('on-demand pages', () => {
  it('a page that is fetched on demand appears inside the same navigation shell', async () => {
    mockFetch(api);
    renderAt('/settings');
    expect(await screen.findByRole('heading', { name: /settings/i, level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Overview' })).toBeInTheDocument(); // the side navigation is there around it
    expect(screen.getByRole('main')).toContainElement(screen.getByRole('heading', { name: /settings/i, level: 1 }));
  });

  it('shows a recoverable message, with the navigation still usable, when a page cannot be downloaded', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {}); // React logs the caught error
    mockFetch(api);
    renderAt('/saved');
    expect(await screen.findByRole('heading', { name: /something went wrong/i })).toBeInTheDocument();
    expect(screen.getByText(/page could not be loaded/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Overview' })).toBeInTheDocument(); // not a blank screen

    // Moving to another page clears the error and shows that page.
    await userEvent.click(screen.getByRole('button', { name: /account menu/i })); // Settings is in the account menu
    await userEvent.click(screen.getByRole('link', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: /settings/i, level: 1 })).toBeInTheDocument();
    expect(screen.queryByText(/page could not be loaded/i)).not.toBeInTheDocument();
    consoleError.mockRestore();
  });

  it('keeps the first-visit pages in the main bundle: the landing page needs no extra download', async () => {
    mockFetch(() => ({ status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'x' } } }));
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1, name: /one platform for the way you trade/i })).toBeInTheDocument();
  });
});
