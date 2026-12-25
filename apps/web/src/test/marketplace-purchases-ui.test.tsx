import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detail, fail, paid, card, renderAt, start, posts, admin, type Reply, type Server } from './marketplace-harness';
import type { ProductAccess, PurchaseItem } from '../lib/purchases';

afterEach(() => vi.unstubAllGlobals());

const FILE = { id: 'f1', name: 'Trend Rider.ex4', sizeBytes: 2048 };
const access = (over: Partial<ProductAccess> = {}): ProductAccess => ({ owned: false, purchase: null, pendingPaymentId: null, acquirable: true, files: [], ...over });
const item = (over: Partial<PurchaseItem> = {}): PurchaseItem => ({
  id: 'pu1', status: 'completed', source: 'payment', amountMinor: 250000, currency: 'KES', createdAt: '2026-03-01T10:00:00Z', completedAt: '2026-03-01T10:01:00Z', revokedAt: null, revokeReason: null,
  hasAccess: true, product: { id: 'p1', slug: 'product-1', name: 'Trend Rider', version: '1.0.0', platform: 'mt4', kind: 'expert_advisor' }, paymentId: 'pay1', paymentStatus: 'succeeded',
  listed: true, files: [FILE], downloadCount: 0, lastDownloadedAt: null, ...over,
});
const payment = (over: Record<string, unknown> = {}) => ({ id: 'pay1', status: 'pending', amountMinor: 250000, currency: 'KES', provider: 'mock', kind: 'product', productSlug: 'product-1', planCode: 'product:product-1', planName: 'Trend Rider', tier: 'marketplace', failureReason: null, payerHint: null, refundedMinor: 0, createdAt: '2026-03-01T10:00:00Z', paidAt: null, refundedAt: null, ...over });
const SANDBOX = { id: 'mock', name: 'Sandbox (test payments)', method: 'sandbox', currencies: ['KES'] };

function withServer(role: string | null, route: Server['route'], extra: Partial<Server> = {}) {
  return start(role, { ...extra, route });
}
const body = (b: unknown): Reply => ({ body: b });

describe('the product page', () => {
  it('asks a visitor to sign in instead of offering a purchase', async () => {
    withServer(null, undefined, { details: { 'product-1': detail(1, { ...paid(1, 250000), purchasable: true } as never) } });
    renderAt('/marketplace/product-1');
    expect(await within(await screen.findByRole('main')).findByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Buy for/ })).not.toBeInTheDocument();
  });

  it('shows "not available" for a listing that cannot be acquired and never asks about access', async () => {
    const s = withServer('free', undefined, { details: { 'product-1': detail(1, { purchasable: false }) } });
    renderAt('/marketplace/product-1');
    expect(await screen.findByText('This product is not available to get right now.')).toBeInTheDocument();
    expect(s.calls.some((c) => c.url.includes('/access'))).toBe(false);
  });

  it('offers a paid product as a link to checkout with its price', async () => {
    withServer('free', (url) => (url.endsWith('/access') ? body({ access: access() }) : undefined), { details: { 'product-1': { ...detail(1), ...paid(1, 250000), purchasable: true } as never } });
    renderAt('/marketplace/product-1');
    expect(await screen.findByRole('link', { name: /^Buy for KES\s2,500$/ })).toHaveAttribute('href', '/marketplace/product-1/checkout');
  });

  it('gets a free product with one click, then shows the files to download', async () => {
    let owned = false;
    const s = withServer('free', (url, method) => {
      if (url.endsWith('/access')) return body({ access: owned ? access({ owned: true, acquirable: false, files: [FILE] }) : access() });
      if (url.endsWith('/purchase') && method === 'POST') { owned = true; return { status: 201, body: { purchase: item(), payment: null, action: null } }; }
      return undefined;
    }, { details: { 'product-1': { ...detail(1), purchasable: true } } });
    renderAt('/marketplace/product-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Get for free' }));
    expect(await screen.findByText('You own this product.')).toBeInTheDocument();
    expect(screen.getByText('Trend Rider.ex4')).toBeInTheDocument();
    expect(posts(s)).toEqual([{ method: 'POST', url: '/api/marketplace/products/product-1/purchase', body: {} }]); // nothing about price or ownership is sent
  });

  it('explains a payment that is still in progress', async () => {
    withServer('free', (url) => (url.endsWith('/access') ? body({ access: access({ pendingPaymentId: 'pay9', acquirable: false }) }) : undefined), { details: { 'product-1': { ...detail(1), ...paid(1, 250000), purchasable: true } as never } });
    renderAt('/marketplace/product-1');
    expect(await screen.findByRole('link', { name: 'Check payment status' })).toHaveAttribute('href', '/billing/payments/pay9');
    expect(screen.queryByRole('link', { name: /Buy for/ })).not.toBeInTheDocument();
  });

  it('shows a plain error when access cannot be checked, and lets the member retry', async () => {
    let n = 0;
    withServer('free', (url) => (url.endsWith('/access') ? (n++ === 0 ? fail(500, 'INTERNAL', 'Something went wrong') : body({ access: access() })) : undefined), { details: { 'product-1': { ...detail(1), ...paid(1, 250000), purchasable: true } as never } });
    renderAt('/marketplace/product-1');
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('link', { name: /^Buy for KES\s2,500$/ })).toBeInTheDocument();
  });
});

describe('downloads', () => {
  const owned = (url: string) => (url.endsWith('/access') ? body({ access: access({ owned: true, acquirable: false, files: [FILE] }) }) : undefined);
  beforeEach(() => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });
  const withDownload = (reply: () => Partial<Response>) => {
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    const spy = vi.fn(async (url: string, init?: RequestInit) => (url.includes('/download') ? (reply() as Response) : base(url, init)));
    vi.stubGlobal('fetch', spy);
    return spy;
  };

  it('downloads through the protected endpoint with the member\'s session', async () => {
    withServer('free', owned, { details: { 'product-1': { ...detail(1), purchasable: true } } });
    const spy = withDownload(() => ({ ok: true, status: 200, blob: async () => new Blob(['x']) }));
    renderAt('/marketplace/product-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Download Trend Rider.ex4' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith('/api/marketplace/products/product-1/files/f1/download', { credentials: 'include' }));
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
  });

  it.each([
    [403, 'PURCHASE_REQUIRED', /no longer have access/],
    [429, 'DOWNLOAD_LIMIT', /daily download limit/],
    [404, 'FILE_UNAVAILABLE', /temporarily unavailable/],
  ])('shows a clear message for %i %s', async (status, code, text) => {
    withServer('free', owned, { details: { 'product-1': { ...detail(1), purchasable: true } } });
    withDownload(() => ({ ok: false, status, json: async () => ({ error: { code, message: 'x' } }) }));
    renderAt('/marketplace/product-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Download Trend Rider.ex4' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});

describe('checkout', () => {
  const route = (acc: ProductAccess, extra?: Server['route']) => (url: string, method: string, b?: Record<string, unknown>) => {
    if (url === '/api/billing/plans') return body({ plans: [], providers: [SANDBOX] });
    if (url.endsWith('/access')) return body({ access: acc });
    return extra?.(url, method, b);
  };
  const prod = { ...detail(1), ...paid(1, 250000), purchasable: true } as never;

  it('shows the server price and sends only the product and payment method, then goes to the payment page', async () => {
    const s = withServer('free', route(access(), (url, method) => {
      if (url.endsWith('/purchase') && method === 'POST') return { status: 201, body: { purchase: item({ status: 'pending' }), payment: payment(), action: { type: 'prompt', message: 'Use the sandbox' } } };
      if (url === '/api/billing/payments/pay1') return body({ payment: payment() });
      return undefined;
    }), { details: { 'product-1': prod } });
    renderAt('/marketplace/product-1/checkout');
    expect(await screen.findByTestId('total')).toHaveTextContent(/KES\s2,500/);
    await userEvent.click(screen.getByRole('button', { name: /^Pay KES\s2,500$/ }));
    expect(await screen.findByText('Waiting for confirmation…')).toBeInTheDocument();
    const sent = posts(s)[0]!;
    expect(sent.url).toBe('/api/marketplace/products/product-1/purchase');
    expect(Object.keys(sent.body!).sort()).toEqual(['idempotencyKey', 'provider']);
    expect(sent.body!.provider).toBe('mock');
  });

  it('shows the server\'s reason when a payment is already in progress', async () => {
    withServer('free', route(access(), (url, method) => (url.endsWith('/purchase') && method === 'POST' ? fail(409, 'PURCHASE_PENDING', 'x', { paymentId: 'pay7' }) : undefined)), { details: { 'product-1': prod } });
    renderAt('/marketplace/product-1/checkout');
    await userEvent.click(await screen.findByRole('button', { name: /^Pay KES\s2,500$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already have a payment in progress');
    expect(screen.getByRole('link', { name: 'Check its status' })).toHaveAttribute('href', '/billing/payments/pay7');
  });

  it('does not offer to pay for something the member already owns or that is not for sale', async () => {
    withServer('free', route(access({ owned: true, acquirable: false })), { details: { 'product-1': prod } });
    renderAt('/marketplace/product-1/checkout');
    expect(await screen.findByText(/already own this product/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pay/ })).not.toBeInTheDocument();
  });

  it('treats a free product as having no checkout', async () => {
    withServer('free', route(access()), { details: { 'product-1': { ...detail(1), purchasable: true } } });
    renderAt('/marketplace/product-1/checkout');
    expect(await screen.findByText(/not found/i)).toBeInTheDocument();
  });
});

describe('payment status for a product', () => {
  const at = (p: Record<string, unknown>) => withServer('free', (url) => (url === '/api/billing/payments/pay1' ? body({ payment: payment(p) }) : undefined));

  it('confirmed: says the product is ready and links to My purchases (not to signals or premium)', async () => {
    at({ status: 'succeeded' });
    renderAt('/billing/payments/pay1');
    expect(await screen.findByText(/Trend Rider is ready to download/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to My purchases' })).toHaveAttribute('href', '/purchases');
    expect(screen.queryByRole('link', { name: 'View signals' })).not.toBeInTheDocument();
  });

  it('failed: offers to try the product again, and never says premium', async () => {
    at({ status: 'failed', failureReason: 'mpesa_1' });
    renderAt('/billing/payments/pay1');
    expect(await screen.findByRole('link', { name: 'Try again' })).toHaveAttribute('href', '/marketplace/product-1');
    // Menus carry the 4HUB AI "Premium" badge; the payment page itself must still never say it.
    const page = document.body.cloneNode(true) as HTMLElement;
    page.querySelectorAll('nav, aside, header').forEach((el) => el.remove());
    expect(page.textContent).toContain('Payment failed');
    expect(page.textContent).not.toMatch(/premium/i);
  });

  it('refunded: says the download is gone', async () => {
    at({ status: 'refunded', refundedMinor: 250000 });
    renderAt('/billing/payments/pay1');
    expect(await screen.findByText(/download is no longer available/)).toBeInTheDocument();
  });
});

describe('my purchases', () => {
  const page = (purchases: PurchaseItem[], over = {}) => body({ purchases, total: purchases.length, limit: 10, offset: 0, hasMore: false, ...over });

  it('shows each purchase with its status, and download buttons only for what the member owns', async () => {
    withServer('free', (url) => (url.startsWith('/api/marketplace/purchases') ? page([
      item({ id: 'a', downloadCount: 3, lastDownloadedAt: '2026-03-05T00:00:00Z' }),
      item({ id: 'b', status: 'pending', hasAccess: false, files: [], paymentId: 'pay2', product: { ...item().product, name: 'Pending Bot', slug: 'pending-bot' } }),
      item({ id: 'c', status: 'failed', hasAccess: false, files: [], product: { ...item().product, name: 'Failed Bot', slug: 'failed-bot' } }),
      item({ id: 'd', status: 'refunded', hasAccess: false, files: [], revokeReason: 'refunded', product: { ...item().product, name: 'Refunded Bot', slug: 'refunded-bot' } }),
      item({ id: 'e', source: 'free', amountMinor: 0, product: { ...item().product, name: 'Free Bot', slug: 'free-bot' } }),
    ]) : undefined));
    renderAt('/purchases');
    const own = await screen.findByRole('article', { name: 'Trend Rider' });
    expect(within(own).getByText('Owned')).toBeInTheDocument();
    expect(within(own).getByText(/3 · last/)).toBeInTheDocument();
    expect(within(own).getByRole('button', { name: 'Download Trend Rider.ex4' })).toBeInTheDocument();
    const pending = screen.getByRole('article', { name: 'Pending Bot' });
    expect(within(pending).getByText('Awaiting payment')).toBeInTheDocument();
    expect(within(pending).queryByRole('button')).not.toBeInTheDocument();
    expect(within(pending).getByRole('link', { name: 'Check payment status' })).toHaveAttribute('href', '/billing/payments/pay2');
    expect(within(screen.getByRole('article', { name: 'Failed Bot' })).getByText('Payment failed')).toBeInTheDocument();
    const refunded = screen.getByRole('article', { name: 'Refunded Bot' });
    expect(within(refunded).getByText('Refunded')).toBeInTheDocument();
    expect(within(refunded).queryByRole('button')).not.toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Free Bot' })).getByText('Free')).toBeInTheDocument();
  });

  it('has an empty state, an error state with retry, and loads more on request', async () => {
    withServer('free', (url) => (url.startsWith('/api/marketplace/purchases') ? page([]) : undefined));
    renderAt('/purchases');
    expect(await screen.findByText('No purchases yet')).toBeInTheDocument();
  });

  it('shows an error with a retry', async () => {
    let n = 0;
    withServer('free', (url) => (url.startsWith('/api/marketplace/purchases') ? (n++ === 0 ? fail(500, 'INTERNAL', 'Something went wrong') : page([item()])) : undefined));
    renderAt('/purchases');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('article', { name: 'Trend Rider' })).toBeInTheDocument();
  });

  it('pages through a long history with "Load more"', async () => {
    const calls: string[] = [];
    withServer('free', (url) => {
      if (!url.startsWith('/api/marketplace/purchases')) return undefined;
      calls.push(url);
      return url.includes('offset=0') ? page([item({ id: 'a' })], { total: 2, hasMore: true }) : page([item({ id: 'b', product: { ...item().product, name: 'Second Bot' } })], { total: 2, offset: 1 });
    });
    renderAt('/purchases');
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('article', { name: 'Second Bot' })).toBeInTheDocument();
    expect(calls.at(-1)).toContain('offset=1');
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('requires sign-in', async () => {
    start(null);
    renderAt('/purchases');
    expect(await screen.findByRole('heading', { name: /sign in|sign in/i })).toBeInTheDocument();
  });

  it('is summarised on the member dashboard', async () => {
    withServer('free', (url) => (url.startsWith('/api/marketplace/purchases') ? page([item()], { total: 4 }) : url.startsWith('/api/member/overview') ? body({ items: [], premium: false }) : url.startsWith('/api/signals') ? body({ signals: [], hasMore: false }) : undefined));
    renderAt('/dashboard');
    expect(await screen.findByText('Your bots and EAs')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'View all purchases (4)' })).toHaveAttribute('href', '/purchases');
  });
});

describe('administrators and product files', () => {
  const FILES = { files: [{ id: 'f1', name: 'Trend Rider.ex4', sizeBytes: 2048, extension: 'ex4', sha256: 'a'.repeat(64), createdAt: '2026-03-01T00:00:00Z' }], limits: { maxFiles: 5, maxMb: 25 } };

  it('lists files, refuses disallowed types before sending, and uploads allowed ones', async () => {
    const s = withServer('admin', (url, method) => {
      if (url.endsWith('/files') && method === 'GET') return body(FILES);
      if (url.endsWith('/files') && method === 'POST') return { status: 201, body: FILES };
      return undefined;
    }, { adminById: { p1: admin(1) } });
    renderAt('/admin/marketplace/p1/edit');
    expect(await screen.findByText('Download files (1 of 5)')).toBeInTheDocument();
    expect(screen.getByText(/SHA-256 aaaaaaaaaaaa/)).toBeInTheDocument();
    const input = screen.getByLabelText('Add files') as HTMLInputElement;
    await userEvent.upload(input, new File(['x'], 'setup.exe'), { applyAccept: false });
    expect(await screen.findByRole('alert')).toHaveTextContent('not an allowed file type');
    expect(posts(s).some((c) => c.url.endsWith('/files'))).toBe(false);
    await userEvent.upload(input, new File(['x'], 'Better.ex5'));
    await userEvent.click(await screen.findByRole('button', { name: 'Upload 1 file' }));
    await waitFor(() => expect(s.calls.some((c) => c.method === 'POST' && c.url.endsWith('/files') && c.files?.[0] === 'Better.ex5')).toBe(true));
  });

  it('never fetches product files for a non-administrator', async () => {
    const s = start('free', { catalogue: [card(1)] });
    renderAt('/marketplace');
    await screen.findByRole('heading', { name: 'Marketplace' });
    expect(s.calls.some((c) => c.url.includes('/admin/'))).toBe(false);
  });
});
