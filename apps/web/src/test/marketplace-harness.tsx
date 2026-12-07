import { render, within } from '@testing-library/react';
import { screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import type { AdminProduct, ProductCard, ProductDetail } from '../lib/marketplace';

// ------------------------------------------------------------------------------------------------ harness
export type Reply = { status?: number; body?: unknown };
export type Call = { method: string; url: string; body?: Record<string, unknown>; files?: string[] };
export const fail = (status: number, code: string, message = 'x', details?: Record<string, string>): Reply => ({ status, body: { error: { code, message, details } } });

export const account = (role: string) => ({ user: {
  id: 'u1', email: 'a@b.co', displayName: 'Ada', role, createdAt: '2026-01-01', country: null, tradingExperience: null, preferredAssets: [],
  notificationPrefs: { newSignals: true, signalUpdates: true, announcements: false }, access: { tier: 'free', premium: false }, restrictions: { muted: null },
} });

export const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  id: `p${n}`, slug: `product-${n}`, name: `Product ${n}`, summary: `Summary for product ${n}.`, platform: 'mt4', kind: 'expert_advisor', category: 'scalping',
  version: '1.0.0', publisher: 'Test Studio', pricing: 'free', isFree: true, priceMinor: 0, currency: 'KES', availability: 'available', status: 'published',
  publishedAt: '2026-01-05T00:00:00Z', cover: { id: `i${n}`, url: `/api/marketplace/products/product-${n}/images/i${n}`, altText: `Product ${n} screenshot 1`, position: 0 }, ...over,
});
export const paid = (n: number, minor: number, over: Partial<ProductCard> = {}) => card(n, { pricing: 'paid', isFree: false, priceMinor: minor, ...over });
export const detail = (n: number, over: Partial<ProductDetail> = {}): ProductDetail => {
  const { cover, ...rest } = card(n);
  return { ...rest, description: `First paragraph of product ${n}.\n\nSecond paragraph of product ${n}.`, images: cover ? [cover] : [], updatedAt: '2026-01-06T00:00:00Z', purchasable: false, ...over };
};
export const admin = (n: number, over: Partial<AdminProduct> = {}): AdminProduct => ({ ...detail(n), createdAt: '2026-01-01T00:00:00Z', archivedAt: null, ...over } as AdminProduct);

export interface Server { calls: Call[]; catalogue: ProductCard[]; details: Record<string, ProductDetail>; adminList: AdminProduct[]; adminById: Record<string, AdminProduct>; route?: (url: string, method: string, body?: Record<string, unknown>) => Reply | undefined }
/** A stand-in server: the public catalogue applies the same filters, search, sort and paging the real one does. */
export function start(role: string | null, extra: Partial<Server> = {}) {
  const s: Server = { calls: [], catalogue: [], details: {}, adminList: [], adminById: {}, ...extra };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? 'GET';
    let body: Record<string, unknown> | undefined; let files: string[] | undefined;
    if (init?.body instanceof FormData) files = [...init.body.getAll('files')].map((f) => (f as File).name);
    else if (init?.body) body = JSON.parse(init.body as string) as Record<string, unknown>;
    s.calls.push({ method, url, ...(body ? { body } : {}), ...(files ? { files } : {}) });
    const r: Reply = (() => {
      const o = s.route?.(url, method, body); if (o) return o;
      if (url.endsWith('/api/me')) return role ? { body: account(role) } : fail(401, 'UNAUTHENTICATED');
      if (url.startsWith('/api/notifications')) return { body: { unread: 0, byCategory: { signal: 0, subscription: 0, payment: 0, community: 0, announcement: 0 }, notifications: [], hasMore: false, nextBefore: null } };
      // A listing with no releases and no reviews: what the product page asks for besides the listing itself.
      if (/^\/api\/marketplace\/products\/[^/?]+\/versions$/.test(url)) return { body: { owned: false, versions: [] } };
      if (/^\/api\/marketplace\/products\/[^/?]+\/reviews(\?.*)?$/.test(url) && method === 'GET')
        return { body: { summary: { count: 0, average: null, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } }, reviews: [], total: 0, limit: 5, offset: 0, hasMore: false, sort: 'newest', viewer: null } };
      const m = url.match(/^\/api\/(admin\/)?marketplace\/products(?:\/([^/?]+))?(?:\?(.*))?$/);
      if (!m || method !== 'GET') return fail(404, 'NOT_FOUND');
      const [, isAdmin, id, qs] = m;
      if (id) {
        const found = isAdmin ? s.adminById[id] : s.details[id];
        return found ? { body: { product: found } } : fail(404, 'NOT_FOUND', 'Product not found');
      }
      const q = new URLSearchParams(qs);
      let list: ProductCard[] = isAdmin ? (s.adminList as unknown as ProductCard[]) : [...s.catalogue];
      for (const k of ['platform', 'kind', 'category', 'pricing', 'availability', 'status'] as const) if (q.get(k)) list = list.filter((p) => (p as unknown as Record<string, string>)[k] === q.get(k));
      for (const term of (q.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean)) list = list.filter((p) => `${p.name} ${p.summary} ${p.publisher}`.toLowerCase().includes(term));
      const sort = q.get('sort') ?? 'newest';
      if (sort === 'price_asc') list.sort((a, b) => a.priceMinor - b.priceMinor); else if (sort === 'price_desc') list.sort((a, b) => b.priceMinor - a.priceMinor); else if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
      const limit = Number(q.get('limit') ?? 12); const offset = Number(q.get('offset') ?? 0);
      const page = list.slice(offset, offset + limit);
      return { body: { products: page, total: list.length, limit, offset, hasMore: offset + page.length < list.length, currency: 'KES' } };
    })();
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.body } as Response;
  }));
  return s;
}
export const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
export const productCalls = (s: Server) => s.calls.filter((c) => c.method === 'GET' && c.url.startsWith('/api/marketplace/products?'));
export const lastQuery = (s: Server) => new URLSearchParams(productCalls(s).at(-1)!.url.split('?')[1]);
export const grid = () => screen.getByRole('list', { name: 'Products' });
export const cards = () => within(grid()).getAllByRole('article');
export const posts = (s: Server) => s.calls.filter((c) => c.method !== 'GET' && !c.url.startsWith('/api/notifications'));

