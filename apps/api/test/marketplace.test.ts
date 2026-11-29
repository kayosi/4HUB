import { beforeAll, describe, expect, it } from 'vitest';
import { get, row, send, setup, type Ctx } from './helpers.js';
import { createProduct, publishedProduct, type Product } from './marketplace-helpers.js';

interface Card { id: string; slug: string; name: string; summary: string; platform: string; kind: string; category: string; version: string; publisher: string;
  pricing: string; isFree: boolean; priceMinor: number; currency: string; availability: string; status: string; cover: { url: string; altText: string } | null }
interface Page { products: Card[]; total: number; limit: number; offset: number; hasMore: boolean }

let ctx: Ctx;
const browse = async (qs = '', cookie?: string) => (await get(ctx, `/api/marketplace/products${qs}`, cookie)).json() as Page;
const names = async (qs = '', cookie?: string) => (await browse(qs, cookie)).products.map((p) => p.name);
const SECRET_DRAFT = 'Secret Draft Bot';
let gold: Product; let trend: Product; let draft: Product; let archived: Product;

beforeAll(async () => {
  ctx = await setup();
  const make = async (over: Record<string, unknown>) => { ctx.clock.advanceMs(60_000); return publishedProduct(ctx, over); };
  gold = await make({ name: 'Gold Scalper Pro', summary: 'Fast scalping on XAUUSD with tight risk control.', platform: 'mt4', kind: 'expert_advisor', category: 'scalping', pricing: 'paid', priceMinor: 499900, availability: 'available', publisher: 'AlphaQuant Labs', version: '1.2.0' });
  trend = await make({ name: 'Trend Rider', summary: 'Follows strong trends across majors.', description: 'A free trend following robot that rides momentum with trailing stops and a daily loss limit.', platform: 'mt5', kind: 'expert_advisor', category: 'trend_following', pricing: 'free', availability: 'available', publisher: 'Open Source Collective' });
  await make({ name: 'Grid Master', summary: 'Automated grid trading for ranging markets.', platform: 'ctrader', kind: 'trading_bot', category: 'grid', pricing: 'paid', priceMinor: 150000, availability: 'coming_soon', publisher: 'AlphaQuant Labs' });
  await make({ name: 'News Hunter', summary: 'Trades the NFP release with strict spread filters.', platform: 'mt5', kind: 'trading_bot', category: 'news_trading', pricing: 'paid', priceMinor: 990000, availability: 'unavailable', publisher: 'Beta Systems' });
  draft = await createProduct(ctx, { name: SECRET_DRAFT, summary: 'An unreleased strategy that must stay hidden.' });
  const arch = await publishedProduct(ctx, { name: 'Old Archived EA', summary: 'Retired robot that should disappear.' });
  await send(ctx, 'POST', `/api/admin/marketplace/products/${arch.id}/archive`, ctx.cookies.admin);
  archived = arch;
});

describe('who can see what', () => {
  it('shows only published products to visitors, members, premium members, moderators and administrators alike', async () => {
    for (const cookie of [undefined, ctx.cookies.free, ctx.cookies.premium, ctx.cookies.moderator, ctx.cookies.admin]) {
      const list = await names('?limit=50', cookie);
      expect(list.sort()).toEqual(['Gold Scalper Pro', 'Grid Master', 'News Hunter', 'Trend Rider']);
    }
  });

  it('hides drafts and archived listings from the public detail page and their images, but not from administrators', async () => {
    for (const p of [draft, archived]) {
      for (const cookie of [undefined, ctx.cookies.free, ctx.cookies.premium, ctx.cookies.moderator]) {
        expect((await get(ctx, `/api/marketplace/products/${p.slug}`, cookie)).statusCode, `${p.slug} ${cookie ? 'member' : 'visitor'}`).toBe(404);
      }
      const asAdmin = await get(ctx, `/api/marketplace/products/${p.slug}`, ctx.cookies.admin);
      expect(asAdmin.statusCode).toBe(200);
      expect(asAdmin.json().product.status).toBe(p.status === 'draft' ? 'draft' : 'archived');
    }
  });

  it('never leaks hidden products through search or filters', async () => {
    expect(await names(`?q=${encodeURIComponent(SECRET_DRAFT)}`)).toEqual([]);
    expect(await names('?q=unreleased')).toEqual([]);
    expect(await names('?q=retired')).toEqual([]);
    expect((await browse('?platform=mt4&limit=50')).products.map((p) => p.name)).not.toContain(SECRET_DRAFT);
    expect((await get(ctx, '/api/marketplace/products?limit=50')).body).not.toContain(SECRET_DRAFT);
  });

  it('returns 404 for unknown or malformed product names', async () => {
    for (const slug of ['does-not-exist', 'Bad_Slug', 'x', 'a'.repeat(80)]) expect((await get(ctx, `/api/marketplace/products/${slug}`)).statusCode, slug).toBe(404);
  });
});

describe('what a listing shows', () => {
  it('gives cards everything needed to browse, with a cover image and no internal data', async () => {
    const card = (await browse('?q=gold')).products[0]!;
    expect(card).toMatchObject({
      name: 'Gold Scalper Pro', platform: 'mt4', kind: 'expert_advisor', category: 'scalping', version: '1.2.0', publisher: 'AlphaQuant Labs',
      pricing: 'paid', isFree: false, priceMinor: 499900, currency: 'KES', availability: 'available', status: 'published',
    });
    expect(card.cover!.url).toBe(`/api/marketplace/products/${card.slug}/images/${(await row<{ id: string }>(ctx, 'select id from marketplace_product_images where product_id = $1', [card.id]))[0]!.id}`);
    expect(card.cover!.altText).toBe('Gold Scalper Pro screenshot 1');
    const raw = JSON.stringify(card);
    for (const secret of ['created_by', 'createdBy', 'updated_by', 'storage', 'size_bytes', 'description']) expect(raw).not.toContain(secret);
  });

  it('shows free products as free with a zero price', async () => {
    const card = (await browse('?q=trend')).products[0]!;
    expect(card).toMatchObject({ pricing: 'free', isFree: true, priceMinor: 0 });
  });

  it('adds the long description, all images and the purchasing note to the detail page', async () => {
    const res = await get(ctx, `/api/marketplace/products/${trend.slug}`);
    const p = res.json().product;
    expect(p).toMatchObject({ name: 'Trend Rider', description: expect.stringContaining('trailing stops'), purchasable: false, availability: 'available' });
    expect(p.images).toHaveLength(1);
    expect(p.images[0]).toMatchObject({ url: expect.stringContaining(`/api/marketplace/products/${trend.slug}/images/`), position: 0 });
    expect(res.body).not.toContain('createdBy');
    expect(res.body).not.toContain('storage_key');
  });

  it('reports each availability state', async () => {
    const by = Object.fromEntries((await browse('?limit=50')).products.map((p) => [p.name, p.availability]));
    expect(by).toEqual({ 'Gold Scalper Pro': 'available', 'Trend Rider': 'available', 'Grid Master': 'coming_soon', 'News Hunter': 'unavailable' });
  });

  it('tells the interface the marketplace currency even when the catalogue is empty', async () => {
    const empty = await setup({ MARKETPLACE_CURRENCY: 'USD' });
    expect((await get(empty, '/api/marketplace/products')).json()).toMatchObject({ products: [], total: 0, currency: 'USD' });
    expect((await get(empty, '/api/admin/marketplace/products', empty.cookies.admin)).json()).toMatchObject({ products: [], currency: 'USD' });
    expect((await get(ctx, '/api/marketplace/products')).json().currency).toBe('KES');
  });

  it('prices every listing in the configured marketplace currency', async () => {
    const usd = await setup({ MARKETPLACE_CURRENCY: 'USD' });
    await publishedProduct(usd, { name: 'Dollar Bot', pricing: 'paid', priceMinor: 2500 });
    const list = (await get(usd, '/api/marketplace/products')).json().products as Card[];
    expect(list[0]).toMatchObject({ currency: 'USD', priceMinor: 2500 });
  });
});

describe('filtering', () => {
  it.each([
    ['platform=mt4', ['Gold Scalper Pro']], ['platform=mt5', ['News Hunter', 'Trend Rider']], ['platform=ctrader', ['Grid Master']],
    ['kind=expert_advisor', ['Gold Scalper Pro', 'Trend Rider']], ['kind=trading_bot', ['Grid Master', 'News Hunter']],
    ['category=scalping', ['Gold Scalper Pro']], ['category=grid', ['Grid Master']], ['category=hedging', []],
    ['pricing=free', ['Trend Rider']], ['pricing=paid', ['Gold Scalper Pro', 'Grid Master', 'News Hunter']],
    ['availability=available', ['Gold Scalper Pro', 'Trend Rider']], ['availability=coming_soon', ['Grid Master']], ['availability=unavailable', ['News Hunter']],
  ])('filters by %s', async (qs, expected) => {
    expect((await names(`?${qs}&limit=50`)).sort()).toEqual(expected);
  });

  it('combines filters (every one must match)', async () => {
    expect(await names('?platform=mt5&pricing=paid')).toEqual(['News Hunter']);
    expect(await names('?platform=mt5&kind=expert_advisor&pricing=free')).toEqual(['Trend Rider']);
    expect(await names('?platform=mt4&kind=trading_bot')).toEqual([]);
    expect(await names('?pricing=paid&availability=available&q=gold')).toEqual(['Gold Scalper Pro']);
  });

  it('reports the total number of matches for any filter', async () => {
    const p = await browse('?platform=mt5');
    expect(p).toMatchObject({ total: 2, hasMore: false });
    expect((await browse('?platform=mt5&category=scalping')).total).toBe(0);
  });

  it.each(['platform=mt3', 'kind=robot', 'category=swing', 'pricing=cheap', 'availability=soon'])('rejects an unknown filter value: %s', async (qs) => {
    expect((await get(ctx, `/api/marketplace/products?${qs}`)).statusCode).toBe(400);
  });
});

describe('search', () => {
  it('finds products by name, ignoring case and matching part of a word', async () => {
    expect(await names('?q=gold')).toEqual(['Gold Scalper Pro']);
    expect(await names('?q=GOLD')).toEqual(['Gold Scalper Pro']);
    expect(await names('?q=scalp')).toEqual(['Gold Scalper Pro']);
  });

  it('also searches the summary, the description and the publisher', async () => {
    expect(await names('?q=NFP')).toEqual(['News Hunter']); // summary
    expect(await names('?q=momentum')).toEqual(['Trend Rider']); // description
    expect((await names('?q=alphaquant')).sort()).toEqual(['Gold Scalper Pro', 'Grid Master']); // publisher
  });

  it('requires every word to match somewhere', async () => {
    expect(await names('?q=alphaquant+grid')).toEqual(['Grid Master']);
    expect(await names('?q=alphaquant+nothing')).toEqual([]);
    expect(await names('?q=gold+scalper+pro')).toEqual(['Gold Scalper Pro']);
  });

  it('returns nothing for text that matches nothing, and everything for an empty search', async () => {
    expect(await names('?q=zzzzzz')).toEqual([]);
    expect((await names('?q=&limit=50')).length).toBe(4);
    expect((await names(`?q=${encodeURIComponent('   ')}&limit=50`)).length).toBe(4);
  });

  it('treats typed characters as plain text, never as a pattern or as SQL', async () => {
    // LIKE wildcards act as word breaks: they can neither match everything nor be abused to build expensive patterns.
    expect(await names(`?q=${encodeURIComponent('gold%')}`)).toEqual(['Gold Scalper Pro']);
    // "g_d" is the words "g" and "d", both found in "Gold". As a SQL wildcard (g?d) it would match nothing, so this proves it is not one.
    expect(await names(`?q=${encodeURIComponent('g_d')}`)).toContain('Gold Scalper Pro');
    expect(await names(`?q=${encodeURIComponent('g_lx')}`)).toEqual([]); // every word must still appear
    expect(await names(`?q=${encodeURIComponent('%%%%%%%%%%%%')}`)).toHaveLength(4); // nothing left to search for
    expect(await names(`?q=${encodeURIComponent("'; drop table marketplace_products; --")}`)).toEqual([]);
    expect(await names(`?q=${encodeURIComponent('\\')}`)).toHaveLength(4);
    expect((await row(ctx, 'select count(*) as n from marketplace_products'))[0]).toMatchObject({ n: expect.anything() });
    expect((await browse('?limit=50')).total).toBe(4); // the table is intact
  });

  it('limits the search text, and the number of words that count', async () => {
    expect((await get(ctx, `/api/marketplace/products?q=${'a'.repeat(101)}`)).statusCode).toBe(400);
    expect(await names('?q=gold+scalper+pro+a+b+c+d+e+f')).toEqual(['Gold Scalper Pro']); // only the first five words are used
  });

  it('combines with filters and paging', async () => {
    expect(await names('?q=alphaquant&pricing=paid&sort=price_asc')).toEqual(['Grid Master', 'Gold Scalper Pro']);
    const page = await browse('?q=alphaquant&limit=1');
    expect(page).toMatchObject({ total: 2, hasMore: true });
    expect(page.products).toHaveLength(1);
  });
});

describe('sorting and paging', () => {
  it('lists the newest published product first by default', async () => {
    expect(await names('?limit=50')).toEqual(['News Hunter', 'Grid Master', 'Trend Rider', 'Gold Scalper Pro']);
  });

  it('sorts by price in either direction, and by name', async () => {
    expect(await names('?sort=price_asc&limit=50')).toEqual(['Trend Rider', 'Grid Master', 'Gold Scalper Pro', 'News Hunter']);
    expect(await names('?sort=price_desc&limit=50')).toEqual(['News Hunter', 'Gold Scalper Pro', 'Grid Master', 'Trend Rider']);
    expect(await names('?sort=name&limit=50')).toEqual(['Gold Scalper Pro', 'Grid Master', 'News Hunter', 'Trend Rider']);
  });

  it('pages through the catalogue with no gaps or repeats', async () => {
    const first = await browse('?sort=name&limit=3');
    expect(first).toMatchObject({ total: 4, limit: 3, offset: 0, hasMore: true });
    const second = await browse('?sort=name&limit=3&offset=3');
    expect(second).toMatchObject({ offset: 3, hasMore: false });
    expect([...first.products, ...second.products].map((p) => p.name)).toEqual(['Gold Scalper Pro', 'Grid Master', 'News Hunter', 'Trend Rider']);
    expect((await browse('?offset=100')).products).toEqual([]);
  });

  it('uses a default page size and validates paging and sorting', async () => {
    expect((await browse('')).limit).toBe(12);
    for (const qs of ['?limit=0', '?limit=51', '?limit=abc', '?offset=-1', '?offset=abc', '?sort=cheapest']) {
      expect((await get(ctx, `/api/marketplace/products${qs}`)).statusCode, qs).toBe(400);
    }
  });

  it('keeps a re-published product in its original place', async () => {
    const own = await setup();
    const a = await publishedProduct(own, { name: 'First Listed' });
    own.clock.advanceMs(60_000);
    await publishedProduct(own, { name: 'Second Listed' });
    own.clock.advanceMs(60_000);
    await send(own, 'POST', `/api/admin/marketplace/products/${a.id}/archive`, own.cookies.admin);
    await send(own, 'POST', `/api/admin/marketplace/products/${a.id}/publish`, own.cookies.admin);
    const list = ((await get(own, '/api/marketplace/products')).json() as Page).products.map((p) => p.name);
    expect(list).toEqual(['Second Listed', 'First Listed']);
  });

  it('serves product pages to anyone without signing in', async () => {
    expect((await get(ctx, `/api/marketplace/products/${gold.slug}`)).statusCode).toBe(200);
    expect((await get(ctx, '/api/marketplace/products')).statusCode).toBe(200);
  });
});
