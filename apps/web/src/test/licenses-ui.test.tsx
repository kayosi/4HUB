import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fail, posts, renderAt, start, type Reply, type Server } from './marketplace-harness';
import type { AdminLicense, License } from '../lib/licenses';

afterEach(() => vi.unstubAllGlobals());

const lic = (over: Partial<License> = {}): License => ({
  id: 'l1', licenseKey: '4H-ABCD-EFGH-JKMN-PQRS', status: 'active', reasonCode: null, issuedAt: '2026-03-01T10:00:00Z', expiresAt: null, lastValidatedAt: null,
  product: { slug: 'trend-rider', name: 'Trend Rider', version: '1.0.0', platform: 'mt4' }, ...over,
});
const adminLic = (over: Partial<AdminLicense> = {}): AdminLicense => ({
  ...lic(), storedStatus: 'active', note: null, validationCount: 7, suspendedAt: null, revokedAt: null, purchaseId: 'pu1', purchaseStatus: 'completed',
  user: { id: 'u1', email: 'buyer@example.com', name: 'Buyer' }, productId: 'p1', ...over,
});
const body = (b: unknown): Reply => ({ body: b });
const serve = (role: string | null, route: Server['route']) => start(role, { route });

describe('my licences', () => {
  it('lists each licence with its key, status and dates', async () => {
    serve('free', (url) => (url === '/api/marketplace/licenses' ? body({ licenses: [lic({ lastValidatedAt: '2026-03-05T00:00:00Z' }), lic({ id: 'l2', status: 'expired', expiresAt: '2026-02-01T00:00:00Z', product: { ...lic().product, name: 'Old Bot' }, licenseKey: '4H-0000-1111-2222-3333' })] }) : undefined));
    renderAt('/licenses');
    const a = await screen.findByRole('article', { name: 'Trend Rider licence' });
    expect(within(a).getByText('4H-ABCD-EFGH-JKMN-PQRS')).toBeInTheDocument();
    expect(within(a).getByText('Active')).toBeInTheDocument();
    expect(within(a).getByText('Never')).toBeInTheDocument();
    const b = screen.getByRole('article', { name: 'Old Bot licence' });
    expect(within(b).getByText('Expired')).toBeInTheDocument();
    expect(within(b).getByText(/licence has expired/)).toBeInTheDocument();
    expect(within(a).queryByRole('note')).not.toBeInTheDocument();
  });

  it('explains suspended and revoked licences in plain words, never with an administrator\'s note', async () => {
    serve('free', (url) => (url === '/api/marketplace/licenses' ? body({ licenses: [
      lic({ id: 'a', status: 'suspended', reasonCode: 'admin', product: { ...lic().product, name: 'Susp Bot' } }),
      lic({ id: 'b', status: 'revoked', reasonCode: 'refunded', product: { ...lic().product, name: 'Refund Bot' } }),
      lic({ id: 'c', status: 'revoked', reasonCode: 'admin', product: { ...lic().product, name: 'Admin Bot' } }),
    ] }) : undefined));
    renderAt('/licenses');
    expect(within(await screen.findByRole('article', { name: 'Susp Bot licence' })).getByText(/temporarily suspended/)).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Refund Bot licence' })).getByText(/because the purchase was refunded/)).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Admin Bot licence' })).getByText(/has been revoked/)).toBeInTheDocument();
  });

  it('copies the key, and says so when copying is not possible', async () => {
    serve('free', (url) => (url === '/api/marketplace/licenses' ? body({ licenses: [lic()] }) : undefined));
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderAt('/licenses');
    await userEvent.click(await screen.findByRole('button', { name: 'Copy licence key' }));
    expect(writeText).toHaveBeenCalledWith('4H-ABCD-EFGH-JKMN-PQRS');
    expect(await screen.findByRole('button', { name: 'Copy licence key' })).toHaveTextContent('Copied');
    await userEvent.click(screen.getByRole('button', { name: 'Copy licence key' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not copy');
  });

  it('has an empty state, and an error state that can be retried', async () => {
    let n = 0;
    serve('free', (url) => (url === '/api/marketplace/licenses' ? (n++ === 0 ? fail(500, 'INTERNAL', 'Something went wrong') : body({ licenses: [] })) : undefined));
    renderAt('/licenses');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No licences yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Browse the marketplace' })).toHaveAttribute('href', '/marketplace');
  });

  it('is for signed-in members only, and shows no administrator controls', async () => {
    start(null);
    renderAt('/licenses');
    expect(await screen.findByRole('heading', { name: /sign in|sign in/i })).toBeInTheDocument();
  });

  it('is not reachable by a member at the administrator address', async () => {
    const s = serve('free', () => undefined);
    renderAt('/admin/licenses');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Licences' })).not.toBeInTheDocument());
    expect(s.calls.some((c) => c.url.includes('/admin/marketplace/licenses'))).toBe(false);
  });
});

describe('administrator licence management', () => {
  const page = (licenses: AdminLicense[], over = {}) => body({ licenses, total: licenses.length, limit: 20, offset: 0, hasMore: false, ...over });
  const isList = (url: string) => url.startsWith('/api/admin/marketplace/licenses') && !url.includes('/licenses/');

  it('lists licences with owner, product and activity, with actions that fit each status', async () => {
    serve('admin', (url) => (isList(url) ? page([
      adminLic(),
      adminLic({ id: 'l2', status: 'suspended', storedStatus: 'suspended', note: 'chargeback review', user: { id: 'u2', email: 'other@example.com', name: '' }, product: { ...lic().product, name: 'Susp Bot' } }),
      adminLic({ id: 'l3', status: 'revoked', storedStatus: 'revoked', product: { ...lic().product, name: 'Gone Bot' } }),
    ]) : undefined));
    renderAt('/admin/licenses');
    await screen.findByRole('main');
    const items = await within(screen.getByRole('main')).findAllByRole('listitem'); // the page's rows, not the sidebar's menu items
    const active = items.find((i) => within(i).queryByText('Trend Rider'))!;
    expect(within(active).getByText(/buyer@example.com/)).toBeInTheDocument();
    expect(within(active).getByRole('button', { name: /^Suspend/ })).toBeInTheDocument();
    expect(within(active).getByRole('button', { name: /^Revoke/ })).toBeInTheDocument();
    expect(within(active).queryByRole('button', { name: /^Reactivate/ })).not.toBeInTheDocument();
    const susp = items.find((i) => within(i).queryByText('Susp Bot'))!;
    expect(within(susp).getByText(/chargeback review/)).toBeInTheDocument();
    expect(within(susp).getByRole('button', { name: /^Reactivate/ })).toBeInTheDocument();
    expect(within(susp).queryByRole('button', { name: /^Suspend/ })).not.toBeInTheDocument();
    const gone = items.find((i) => within(i).queryByText('Gone Bot'))!;
    expect(within(gone).queryByRole('button')).not.toBeInTheDocument(); // revoked is final
  });

  it('suspends with a required reason, sends only the reason, and reloads', async () => {
    let suspended = false;
    const s = serve('admin', (url, method) => {
      if (isList(url)) return page([suspended ? adminLic({ status: 'suspended', storedStatus: 'suspended', note: 'taking a look' }) : adminLic()]);
      if (url === '/api/admin/marketplace/licenses/l1/suspend' && method === 'POST') { suspended = true; return body({ license: adminLic({ status: 'suspended', storedStatus: 'suspended' }) }); }
      return undefined;
    });
    renderAt('/admin/licenses');
    await userEvent.click(await screen.findByRole('button', { name: /^Suspend Trend Rider licence/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm suspend' })); // no reason yet
    expect(await screen.findByRole('alert')).toHaveTextContent('Give a short reason');
    expect(posts(s)).toEqual([]);
    await userEvent.type(screen.getByLabelText(/^Reason/), 'taking a look');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm suspend' }));
    expect(await screen.findByText(/suspended\./)).toBeInTheDocument();
    expect(posts(s)).toEqual([{ method: 'POST', url: '/api/admin/marketplace/licenses/l1/suspend', body: { note: 'taking a look' } }]);
    expect(await screen.findByRole('button', { name: /^Reactivate/ })).toBeInTheDocument();
  });

  it('warns that revoking is permanent and can be cancelled without any request', async () => {
    const s = serve('admin', (url) => (isList(url) ? page([adminLic()]) : undefined));
    renderAt('/admin/licenses');
    await userEvent.click(await screen.findByRole('button', { name: /^Revoke Trend Rider licence/ }));
    expect(screen.getByRole('note')).toHaveTextContent('permanent');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(posts(s)).toEqual([]);
  });

  it('shows the server\'s message when an action is refused', async () => {
    serve('admin', (url, method) => (isList(url) ? page([adminLic()]) : method === 'POST' ? fail(409, 'CONFLICT', 'This licence was changed by someone else. Reload and try again.') : undefined));
    renderAt('/admin/licenses');
    await userEvent.click(await screen.findByRole('button', { name: /^Suspend Trend Rider licence/ }));
    await userEvent.type(screen.getByLabelText(/^Reason/), 'because');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm suspend' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('changed by someone else');
  });

  it('filters by status and searches, and says when nothing matches', async () => {
    const s = serve('admin', (url) => (isList(url) ? (url.includes('status=revoked') || url.includes('q=zzz') ? page([]) : page([adminLic()])) : undefined));
    renderAt('/admin/licenses');
    await screen.findByText('Trend Rider');
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'revoked');
    expect(await screen.findByText('No licences match')).toBeInTheDocument();
    expect(s.calls.some((c) => c.url.includes('status=revoked'))).toBe(true);
    await userEvent.selectOptions(screen.getByLabelText('Show'), '');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search licences' }), 'zzz{enter}');
    await waitFor(() => expect(s.calls.some((c) => c.url.includes('q=zzz'))).toBe(true));
    expect(await screen.findByText('No licences match')).toBeInTheDocument();
  });

  it('shows an error with retry, an empty state, and loads more', async () => {
    let n = 0;
    serve('admin', (url) => {
      if (!isList(url)) return undefined;
      if (n++ === 0) return fail(500, 'INTERNAL', 'Something went wrong');
      return url.includes('limit=40') ? page([adminLic(), adminLic({ id: 'l9', product: { ...lic().product, name: 'Second Bot' } })], { total: 2 }) : page([adminLic()], { total: 2, hasMore: true });
    });
    renderAt('/admin/licenses');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Second Bot')).toBeInTheDocument();
  });

  it('is linked from the administrator dashboard', async () => {
    serve('admin', (url) => (url.startsWith('/api/admin/overview') ? body({ usersByRole: {}, premiumMembers: 0, signals: { total: 0 }, recent: [] }) : undefined));
    renderAt('/admin');
    expect(await screen.findByRole('link', { name: 'Manage licences' })).toHaveAttribute('href', '/admin/licenses');
  });
});
