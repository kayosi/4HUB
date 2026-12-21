import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { Button } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';

type Handler = (url: string, init?: RequestInit) => { status?: number; body?: unknown };
function mockFetch(handler: Handler) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const { status = 200, body } = handler(url, init);
    return { ok: status < 400, status, json: async () => body } as Response;
  }));
}
const user = (role: string) => ({ user: { id: '1', email: 'a@b.co', displayName: 'Ada', role, createdAt: '2026-01-01', access: { tier: 'free', premium: role === 'admin' } } });
const renderAt = (path: string) =>
  render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);

afterEach(() => vi.unstubAllGlobals());

describe('ui components', () => {
  it('Button shows a busy state and disables itself', () => {
    render(<Button loading>Save</Button>);
    expect(screen.getByRole('button')).toBeDisabled();
  });
  it('renders empty and error states, retry works', async () => {
    const retry = vi.fn();
    render(<><EmptyState title="Nothing yet" /><ErrorState onRetry={retry} /></>);
    expect(screen.getByText('Nothing yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(retry).toHaveBeenCalled();
  });
});

describe('routing and guards', () => {
  it('shows the landing page to visitors', async () => {
    mockFetch(() => ({ status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'x' } } }));
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1, name: /one platform for the way you trade/i })).toBeInTheDocument();
  });

  it('redirects visitors from /dashboard to login', async () => {
    mockFetch(() => ({ status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'x' } } }));
    renderAt('/dashboard');
    expect(await screen.findByRole('heading', { name: /sign in/i })).toBeInTheDocument();
  });

  it('shows access denied on /admin for a non-admin member', async () => {
    mockFetch((url) => (url.endsWith('/me') ? { body: user('free') } : { body: {} }));
    renderAt('/admin');
    expect(await screen.findByRole('heading', { name: /access denied/i })).toBeInTheDocument();
  });

  it('renders the member dashboard overview with its real sections for a signed-in member', async () => {
    mockFetch((url) =>
      url.endsWith('/me') ? { body: user('free') }
        : url.includes('/signals') ? { body: { signals: [], hasMore: false } }
        : url.includes('/marketplace/purchases') ? { body: { purchases: [], total: 0 } }
        : url.includes('/resources') ? { body: { resources: [{ id: 'r1', title: 'Reading candlesticks', description: null, youtubeId: 'dQw4w9WgXcQ', createdAt: '2026-01-01' }] } }
        : url.includes('/rooms') ? { body: { rooms: [{ id: 'g1', slug: 'general', name: 'General', description: '', category: 'general_discussion', access: 'public', locked: false }] } }
        : { body: {} },
    );
    renderAt('/dashboard');
    expect(await screen.findByRole('heading', { name: /welcome, ada/i })).toBeInTheDocument();
    expect(await screen.findByText('No bots or EAs yet')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /reading candlesticks/i })).toHaveAttribute('href', '/resources');
    expect(await screen.findByRole('link', { name: 'General' })).toHaveAttribute('href', '/rooms/general');
    // Free members are pointed at the plans; the chart is a link away and its own page exists.
    expect(screen.getByRole('link', { name: /see premium plans/i })).toHaveAttribute('href', '/pricing');
    expect(screen.getByRole('link', { name: /open full chart/i })).toHaveAttribute('href', '/markets');
  });

  it('shows an error state with retry when the API fails', async () => {
    mockFetch((url) => (url.endsWith('/me') ? { body: user('free') } : { status: 500, body: { error: { code: 'INTERNAL', message: 'Boom' } } }));
    renderAt('/dashboard');
    expect((await screen.findAllByRole('button', { name: /try again/i })).length).toBeGreaterThan(0);
  });

  it('validates the login form before calling the API', async () => {
    const fetchSpy = vi.fn();
    mockFetch((url) => {
      fetchSpy(url);
      return { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'x' } } };
    });
    renderAt('/login');
    await screen.findByRole('heading', { name: /sign in/i });
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(await screen.findByText(/valid email/i)).toBeInTheDocument();
    await waitFor(() => expect(fetchSpy).not.toHaveBeenCalledWith('/api/auth/login'));
  });
});
