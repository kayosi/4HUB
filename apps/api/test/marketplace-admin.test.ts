import { beforeAll, describe, expect, it } from 'vitest';
import { countRows, get, row, send, setup, type Ctx } from './helpers.js';
import { createProduct, payload, publishedProduct, upload, PNG } from './marketplace-helpers.js';

let ctx: Ctx;
const A = '/api/admin/marketplace/products';
const adminList = async (qs = '') => (await get(ctx, `${A}${qs}`, ctx.cookies.admin)).json() as { products: { id: string; name: string; status: string }[]; total: number; hasMore: boolean };
const publicNames = async () => ((await get(ctx, '/api/marketplace/products?limit=50')).json().products as { name: string }[]).map((p) => p.name);
beforeAll(async () => { ctx = await setup(); });

describe('listing management is administrator-only (server-side)', () => {
  it('refuses visitors (401) and members, premium members and moderators (403) on every endpoint, changing nothing', async () => {
    const p = await createProduct(ctx);
    const before = await countRows(ctx, 'marketplace_products');
    const calls: ['GET' | 'POST' | 'PATCH' | 'DELETE', string, unknown?][] = [
      ['GET', A], ['GET', `${A}/${p.id}`], ['POST', A, payload()], ['PATCH', `${A}/${p.id}`, { name: 'Hijacked name' }],
      ['POST', `${A}/${p.id}/publish`], ['POST', `${A}/${p.id}/archive`], ['PATCH', `${A}/${p.id}/images/${p.id}`, { altText: 'x' }], ['DELETE', `${A}/${p.id}/images/${p.id}`],
    ];
    for (const [method, url, body] of calls) {
      const visitor = method === 'GET' ? await get(ctx, url) : await send(ctx, method, url, undefined, body);
      expect(visitor.statusCode, `visitor ${method} ${url}`).toBe(401);
      for (const who of ['free', 'premium', 'moderator'] as const) {
        const res = method === 'GET' ? await get(ctx, url, ctx.cookies[who]) : await send(ctx, method, url, ctx.cookies[who], body);
        expect(res.statusCode, `${who} ${method} ${url}`).toBe(403);
      }
    }
    expect(await countRows(ctx, 'marketplace_products')).toBe(before);
    expect((await row(ctx, 'select name, status from marketplace_products where id = $1', [p.id]))[0]).toMatchObject({ name: p.name, status: 'draft' });
  });

  it('lets only an administrator upload images', async () => {
    const p = await createProduct(ctx);
    expect((await upload(ctx, p.id, [{ data: PNG }], null)).statusCode).toBe(401); // a real visitor: no session at all
    for (const cookie of [ctx.cookies.free, ctx.cookies.premium, ctx.cookies.moderator]) expect((await upload(ctx, p.id, [{ data: PNG }], cookie)).statusCode).toBe(403);
    expect((await upload(ctx, p.id, [{ data: PNG }])).statusCode).toBe(201); // control: the same request as an administrator does work
    expect(await countRows(ctx, 'marketplace_product_images', 'product_id = $1', [p.id])).toBe(1); // only the administrator's control upload
    expect(ctx.storedFiles().length).toBe(1);
  });

  it('a demoted administrator loses access immediately', async () => {
    const { seedUser, loginCookie } = await import('./helpers.js');
    const u = await seedUser(ctx.db, 'free', 'was-admin@example.com');
    await send(ctx, 'PATCH', `/api/admin/users/${u.id}/role`, ctx.cookies.admin, { role: 'admin' });
    const cookie = await loginCookie(ctx.app, 'was-admin@example.com');
    expect((await get(ctx, A, cookie)).statusCode).toBe(200);
    await send(ctx, 'PATCH', `/api/admin/users/${u.id}/role`, ctx.cookies.admin, { role: 'free' });
    expect((await get(ctx, A, cookie)).statusCode).toBe(403);
  });
});

describe('creating a listing', () => {
  it('creates a draft priced in the marketplace currency, with the author recorded and the action audited', async () => {
    const res = await send(ctx, 'POST', A, ctx.cookies.admin, payload({ name: 'Brand New Robot', pricing: 'paid', priceMinor: 250000, platform: 'ctrader', kind: 'trading_bot', category: 'grid', version: 'v2.1.0' }));
    expect(res.statusCode).toBe(201);
    const p = res.json().product;
    expect(p).toMatchObject({
      slug: 'brand-new-robot', name: 'Brand New Robot', status: 'draft', platform: 'ctrader', kind: 'trading_bot', category: 'grid', version: 'v2.1.0', publisher: 'Test Studio',
      pricing: 'paid', isFree: false, priceMinor: 250000, currency: 'KES', availability: 'coming_soon', images: [], purchasable: false, publishedAt: null,
    });
    const [stored] = await row<{ created_by: string }>(ctx, 'select created_by from marketplace_products where id = $1', [p.id]);
    expect(stored!.created_by).toBe(ctx.users.admin.id);
    const [log] = await row<{ actor_id: string; data: Record<string, unknown> }>(ctx, "select actor_id, data from audit_log where action = 'marketplace.product.created' and entity_id = $1", [p.id]);
    expect(log).toMatchObject({ actor_id: ctx.users.admin.id, data: { slug: 'brand-new-robot', platform: 'ctrader', pricing: 'paid', priceMinor: 250000 } });
  });

  it('does not show a new draft in the public catalogue', async () => {
    const p = await createProduct(ctx, { name: 'Invisible Until Published' });
    expect(await publicNames()).not.toContain(p.name);
    expect((await get(ctx, `/api/marketplace/products/${p.slug}`)).statusCode).toBe(404);
  });

  it('accepts a chosen URL name, or derives one from the name', async () => {
    expect((await createProduct(ctx, { name: 'Custom Slug Bot', slug: 'my-custom-slug' })).slug).toBe('my-custom-slug');
    expect((await createProduct(ctx, { name: 'Gold & Silver: Café Bot!' })).slug).toBe('gold-silver-cafe-bot');
  });

  it('rejects a duplicate URL name, including one held by an archived product', async () => {
    const first = await createProduct(ctx, { name: 'Unique Name Bot' });
    expect((await send(ctx, 'POST', A, ctx.cookies.admin, payload({ name: 'Another Name', slug: first.slug }))).statusCode).toBe(409);
    expect((await send(ctx, 'POST', A, ctx.cookies.admin, payload({ name: 'Unique Name Bot' }))).statusCode).toBe(409);
    await send(ctx, 'POST', `${A}/${first.id}/archive`, ctx.cookies.admin);
    expect((await send(ctx, 'POST', A, ctx.cookies.admin, payload({ name: 'Unique Name Bot' }))).statusCode).toBe(409);
  });

  it('rejects a name from which no URL name can be derived', async () => {
    const res = await send(ctx, 'POST', A, ctx.cookies.admin, payload({ name: '!!!???' }));
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details.slug).toBeTruthy();
  });

  it.each(['1', '1.2', 'v2.0.1', '1.0.0-beta1', '10.20.30.40'])('accepts the version %s', async (version) => {
    expect((await send(ctx, 'POST', A, ctx.cookies.admin, payload({ version }))).statusCode).toBe(201);
  });

  it('allows a multi-line description and strips invisible spoofing characters', async () => {
    const res = await send(ctx, 'POST', A, ctx.cookies.admin, payload({ name: 'Clean\u202E Name\u200B Bot', description: 'Line one of the description.\n\nLine two, after a blank line, is fine too.' }));
    expect(res.statusCode).toBe(201);
    expect(res.json().product.name).toBe('Clean Name Bot');
    expect(res.json().product.description).toContain('\n\n');
  });

  it.each([
    ['name too short', { name: 'ab' }, 'name'], ['name too long', { name: 'x'.repeat(101) }, 'name'], ['name with control characters', { name: 'Bad\u0007name' }, 'name'],
    ['missing name', { name: undefined }, 'name'], ['summary too short', { summary: 'short' }, 'summary'], ['summary too long', { summary: 'x'.repeat(201) }, 'summary'],
    ['description too short', { description: 'too short' }, 'description'], ['description too long', { description: 'x'.repeat(5001) }, 'description'],
    ['unknown platform', { platform: 'mt3' }, 'platform'], ['unknown kind', { kind: 'robot' }, 'kind'], ['unknown category', { category: 'swing' }, 'category'],
    ['version "latest"', { version: 'latest' }, 'version'], ['version with double dots', { version: '1..2' }, 'version'], ['version too long', { version: '1.2.3.4.5.6.7.8.9.0.1' }, 'version'],
    ['publisher too short', { publisher: 'x' }, 'publisher'], ['publisher too long', { publisher: 'x'.repeat(81) }, 'publisher'], ['unknown pricing', { pricing: 'freemium' }, 'pricing'],
    ['negative price', { pricing: 'paid', priceMinor: -5 }, 'priceMinor'], ['fractional price', { pricing: 'paid', priceMinor: 10.5 }, 'priceMinor'],
    ['absurd price', { pricing: 'paid', priceMinor: 999_999_999 }, 'priceMinor'], ['price as text', { pricing: 'paid', priceMinor: '5000' }, 'priceMinor'],
    ['unknown availability', { availability: 'soon' }, 'availability'], ['slug with capitals', { slug: 'Bad_Slug' }, 'slug'],
    ['status supplied', { status: 'published' }, null], ['currency supplied', { currency: 'USD' }, null], ['author supplied', { createdBy: '00000000-0000-4000-8000-000000000000' }, null],
    ['publication date supplied', { publishedAt: '2020-01-01T00:00:00Z' }, null], ['images supplied', { images: [] }, null],
  ])('rejects invalid input: %s', async (_l, over, field) => {
    const before = await countRows(ctx, 'marketplace_products');
    const res = await send(ctx, 'POST', A, ctx.cookies.admin, payload(over));
    expect(res.statusCode).toBe(400);
    if (field) expect(Object.keys(res.json().error.details)).toContain(field);
    expect(await countRows(ctx, 'marketplace_products')).toBe(before);
  });

  it('enforces that free means free and paid means a price', async () => {
    const bad = [{ pricing: 'free', priceMinor: 100 }, { pricing: 'paid' }, { pricing: 'paid', priceMinor: 0 }];
    for (const over of bad) {
      const res = await send(ctx, 'POST', A, ctx.cookies.admin, payload(over));
      expect(res.statusCode, JSON.stringify(over)).toBe(400);
      expect(res.json().error.details.priceMinor).toBeTruthy();
    }
    expect((await send(ctx, 'POST', A, ctx.cookies.admin, payload({ pricing: 'free', priceMinor: 0 }))).statusCode).toBe(201);
    expect((await send(ctx, 'POST', A, ctx.cookies.admin, payload({ pricing: 'paid', priceMinor: 100 }))).statusCode).toBe(201);
  });

  it('keeps those rules even if the API is bypassed', async () => {
    const insert = (pricing: string, price: number, platform = 'mt4') => ctx.db.query(
      `insert into marketplace_products (id, slug, name, summary, description, platform, kind, category, version, publisher, pricing, price_minor, currency, created_by)
       values (gen_random_uuid(), $1, 'Bypass', 'summary text', 'description text', $2, 'expert_advisor', 'other', '1.0', 'Pub', $3, $4, 'KES', $5)`,
      [`bypass-${Math.random().toString(36).slice(2)}`, platform, pricing, price, ctx.users.admin.id]);
    await expect(insert('free', 500)).rejects.toThrow();
    await expect(insert('paid', 0)).rejects.toThrow();
    await expect(insert('paid', -1)).rejects.toThrow();
    await expect(insert('free', 0, 'mt3')).rejects.toThrow();
    await expect(insert('free', 0)).resolves.toBeDefined();
  });
});

describe('editing a listing', () => {
  it('changes only the fields sent, records who and what, and never the URL name or status', async () => {
    const p = await createProduct(ctx, { name: 'Editable Bot', pricing: 'paid', priceMinor: 100000 });
    const res = await send(ctx, 'PATCH', `${A}/${p.id}`, ctx.cookies.admin, { summary: 'A freshly rewritten summary line.', version: '1.1.0', availability: 'available', priceMinor: 120000 });
    expect(res.statusCode).toBe(200);
    expect(res.json().product).toMatchObject({ slug: p.slug, name: 'Editable Bot', summary: 'A freshly rewritten summary line.', version: '1.1.0', availability: 'available', priceMinor: 120000, status: 'draft' });
    const [log] = await row<{ actor_id: string; data: { changed: string[]; from: { priceMinor: number }; to: { priceMinor: number; availability: string } } }>(
      ctx, "select actor_id, data from audit_log where action = 'marketplace.product.updated' and entity_id = $1", [p.id]);
    expect(log!.actor_id).toBe(ctx.users.admin.id);
    expect(log!.data.changed.sort()).toEqual(['availability', 'priceMinor', 'summary', 'version']);
    expect(log!.data).toMatchObject({ from: { priceMinor: 100000 }, to: { priceMinor: 120000, availability: 'available' } });
    expect((await row(ctx, 'select updated_by from marketplace_products where id = $1', [p.id]))[0]).toMatchObject({ updated_by: ctx.users.admin.id });
  });

  it('records nothing for an edit that changes nothing', async () => {
    const p = await createProduct(ctx);
    await send(ctx, 'PATCH', `${A}/${p.id}`, ctx.cookies.admin, { name: p.name, version: '1.0.0' });
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.product.updated' and entity_id = $1", [p.id])).toBe(0);
  });

  it.each([
    ['empty body', {}], ['changing the URL name', { slug: 'new-slug-here' }], ['changing the status', { status: 'published' }], ['changing the currency', { currency: 'USD' }],
    ['changing the author', { createdBy: '00000000-0000-4000-8000-000000000000' }], ['invalid platform', { platform: 'mt3' }], ['short name', { name: 'ab' }],
    ['bad version', { version: 'latest' }], ['unknown availability', { availability: 'maybe' }], ['negative price', { priceMinor: -1 }],
  ])('rejects %s', async (_l, body) => {
    const p = await createProduct(ctx);
    expect((await send(ctx, 'PATCH', `${A}/${p.id}`, ctx.cookies.admin, body)).statusCode).toBe(400);
    expect((await row(ctx, 'select name, slug, status from marketplace_products where id = $1', [p.id]))[0]).toMatchObject({ name: p.name, slug: p.slug, status: 'draft' });
  });

  it('keeps free and paid consistent whichever fields change', async () => {
    const free = await createProduct(ctx, { pricing: 'free' });
    expect((await send(ctx, 'PATCH', `${A}/${free.id}`, ctx.cookies.admin, { priceMinor: 500 })).statusCode).toBe(400); // a free product cannot get a price
    expect((await send(ctx, 'PATCH', `${A}/${free.id}`, ctx.cookies.admin, { pricing: 'paid' })).statusCode).toBe(400); // paid needs one
    const toPaid = await send(ctx, 'PATCH', `${A}/${free.id}`, ctx.cookies.admin, { pricing: 'paid', priceMinor: 750 });
    expect(toPaid.json().product).toMatchObject({ pricing: 'paid', priceMinor: 750, isFree: false });

    const toFree = await send(ctx, 'PATCH', `${A}/${free.id}`, ctx.cookies.admin, { pricing: 'free' }); // price resets to zero
    expect(toFree.json().product).toMatchObject({ pricing: 'free', priceMinor: 0, isFree: true });

    const paid = await createProduct(ctx, { pricing: 'paid', priceMinor: 900 });
    expect((await send(ctx, 'PATCH', `${A}/${paid.id}`, ctx.cookies.admin, { priceMinor: 0 })).statusCode).toBe(400);
    expect((await send(ctx, 'PATCH', `${A}/${paid.id}`, ctx.cookies.admin, { name: 'Renamed Paid Bot' })).json().product.priceMinor).toBe(900); // untouched
    expect((await row(ctx, 'select pricing, price_minor from marketplace_products where id = $1', [paid.id]))[0]).toMatchObject({ pricing: 'paid', price_minor: 900 });
  });

  it('shows edits to a published listing in the public catalogue straight away', async () => {
    const p = await publishedProduct(ctx, { name: 'Live Edit Bot', pricing: 'paid', priceMinor: 100000, availability: 'coming_soon' });
    await send(ctx, 'PATCH', `${A}/${p.id}`, ctx.cookies.admin, { priceMinor: 80000, availability: 'available', version: '2.0.0' });
    const detail = (await get(ctx, `/api/marketplace/products/${p.slug}`)).json().product;
    expect(detail).toMatchObject({ priceMinor: 80000, availability: 'available', version: '2.0.0' });
  });

  it('can edit an archived listing, and returns 404 for unknown or malformed ids', async () => {
    const p = await publishedProduct(ctx);
    await send(ctx, 'POST', `${A}/${p.id}/archive`, ctx.cookies.admin);
    expect((await send(ctx, 'PATCH', `${A}/${p.id}`, ctx.cookies.admin, { summary: 'Fixed while archived, before re-publishing.' })).statusCode).toBe(200);
    for (const id of ['nope', '00000000-0000-4000-8000-000000000000']) {
      expect((await send(ctx, 'PATCH', `${A}/${id}`, ctx.cookies.admin, { name: 'Some name' })).statusCode).toBe(404);
      expect((await get(ctx, `${A}/${id}`, ctx.cookies.admin)).statusCode).toBe(404);
      expect((await send(ctx, 'POST', `${A}/${id}/publish`, ctx.cookies.admin)).statusCode).toBe(404);
    }
  });
});

describe('publishing and archiving', () => {
  it('will not publish a listing without an image, and changes nothing when it refuses', async () => {
    const p = await createProduct(ctx, { name: 'No Preview Bot' });
    const res = await send(ctx, 'POST', `${A}/${p.id}/publish`, ctx.cookies.admin);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details.images).toBeTruthy();
    expect((await row(ctx, 'select status, published_at from marketplace_products where id = $1', [p.id]))[0]).toMatchObject({ status: 'draft', published_at: null });
    expect(await publicNames()).not.toContain('No Preview Bot');
  });

  it('publishes a listing with an image: it becomes public, dated and audited', async () => {
    const p = await createProduct(ctx, { name: 'Ready To Go Bot' });
    await upload(ctx, p.id);
    const res = await send(ctx, 'POST', `${A}/${p.id}/publish`, ctx.cookies.admin);
    expect(res.statusCode).toBe(200);
    expect(res.json().product).toMatchObject({ status: 'published', archivedAt: null });
    expect(res.json().product.publishedAt).toBeTruthy();
    expect(await publicNames()).toContain('Ready To Go Bot');
    expect((await get(ctx, `/api/marketplace/products/${p.slug}`)).statusCode).toBe(200);
    const [log] = await row<{ actor_id: string; data: { from: string } }>(ctx, "select actor_id, data from audit_log where action = 'marketplace.product.published' and entity_id = $1", [p.id]);
    expect(log).toMatchObject({ actor_id: ctx.users.admin.id, data: { from: 'draft' } });
  });

  it('cannot publish twice', async () => {
    const p = await publishedProduct(ctx);
    expect((await send(ctx, 'POST', `${A}/${p.id}/publish`, ctx.cookies.admin)).statusCode).toBe(409);
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.product.published' and entity_id = $1", [p.id])).toBe(1);
  });

  it('archives a listing: it leaves the public catalogue, its page and its images, but not the administrator\'s view', async () => {
    const p = await publishedProduct(ctx, { name: 'Soon Archived Bot' });
    const imageId = (await row<{ id: string }>(ctx, 'select id from marketplace_product_images where product_id = $1', [p.id]))[0]!.id;
    expect((await get(ctx, `/api/marketplace/products/${p.slug}/images/${imageId}`)).statusCode).toBe(200);
    const res = await send(ctx, 'POST', `${A}/${p.id}/archive`, ctx.cookies.admin);
    expect(res.statusCode).toBe(200);
    expect(res.json().product).toMatchObject({ status: 'archived' });
    expect(res.json().product.archivedAt).toBeTruthy();
    expect(await publicNames()).not.toContain('Soon Archived Bot');
    expect((await get(ctx, `/api/marketplace/products/${p.slug}`)).statusCode).toBe(404);
    expect((await get(ctx, `/api/marketplace/products/${p.slug}/images/${imageId}`)).statusCode).toBe(404);
    expect((await get(ctx, `${A}/${p.id}`, ctx.cookies.admin)).json().product.status).toBe('archived');
    expect((await adminList('?status=archived&limit=50')).products.map((x) => x.name)).toContain('Soon Archived Bot');
  });

  it('can archive a draft, cannot archive twice, and audits each archive once', async () => {
    const p = await createProduct(ctx);
    expect((await send(ctx, 'POST', `${A}/${p.id}/archive`, ctx.cookies.admin)).statusCode).toBe(200);
    expect((await send(ctx, 'POST', `${A}/${p.id}/archive`, ctx.cookies.admin)).statusCode).toBe(409);
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.product.archived' and entity_id = $1", [p.id])).toBe(1);
  });

  it('can publish an archived listing again, keeping its first publication date', async () => {
    const own = await setup();
    const p = await publishedProduct(own, { name: 'Comes Back Bot' });
    const first = (await row<{ published_at: Date }>(own, 'select published_at from marketplace_products where id = $1', [p.id]))[0]!.published_at;
    own.clock.advanceMs(3_600_000);
    await send(own, 'POST', `${A}/${p.id}/archive`, own.cookies.admin);
    own.clock.advanceMs(3_600_000);
    const res = await send(own, 'POST', `${A}/${p.id}/publish`, own.cookies.admin);
    expect(res.statusCode).toBe(200);
    expect(res.json().product).toMatchObject({ status: 'published', archivedAt: null });
    expect(new Date(res.json().product.publishedAt).getTime()).toBe(first.getTime());
    expect(((await get(own, '/api/marketplace/products')).json().products as { name: string }[]).map((x) => x.name)).toContain('Comes Back Bot');
  });

  it('lists every status for an administrator, with filters, search and paging', async () => {
    const own = await setup();
    const d = await createProduct(own, { name: 'Zeta Draft' });
    const p = await publishedProduct(own, { name: 'Zeta Published' });
    const a = await publishedProduct(own, { name: 'Zeta Archived' });
    await send(own, 'POST', `${A}/${a.id}/archive`, own.cookies.admin);
    const list = async (qs: string) => ((await get(own, `${A}${qs}`, own.cookies.admin)).json().products as { id: string; status: string }[]);
    expect((await list('?limit=50')).map((x) => x.id).sort()).toEqual([d.id, p.id, a.id].sort());
    expect((await list('?status=draft')).map((x) => x.id)).toEqual([d.id]);
    expect((await list('?status=published')).map((x) => x.id)).toEqual([p.id]);
    expect((await list('?status=archived')).map((x) => x.id)).toEqual([a.id]);
    expect((await list('?q=zeta+draft')).map((x) => x.id)).toEqual([d.id]);
    const paged = (await get(own, `${A}?limit=2`, own.cookies.admin)).json();
    expect(paged).toMatchObject({ total: 3, hasMore: true });
    expect((await get(own, `${A}?status=deleted`, own.cookies.admin)).statusCode).toBe(400);
  });
});

describe('audit trail', () => {
  it('records each management action with the administrator who did it', async () => {
    const p = await createProduct(ctx, { name: 'Audited Bot' });
    await send(ctx, 'PATCH', `${A}/${p.id}`, ctx.cookies.admin, { version: '3.0.0' });
    await upload(ctx, p.id);
    await send(ctx, 'POST', `${A}/${p.id}/publish`, ctx.cookies.admin);
    await send(ctx, 'POST', `${A}/${p.id}/archive`, ctx.cookies.admin);
    const log = await row<{ action: string; actor_id: string }>(ctx, "select action, actor_id from audit_log where entity_id = $1 and entity_type = 'marketplace_product'", [p.id]);
    expect(log.map((l) => l.action).sort()).toEqual([
      'marketplace.product.archived', 'marketplace.product.created', 'marketplace.product.images_added', 'marketplace.product.published', 'marketplace.product.updated',
    ]);
    expect(log.every((l) => l.actor_id === ctx.users.admin.id)).toBe(true);
  });

  it('records nothing for refused or invalid actions', async () => {
    const p = await createProduct(ctx);
    const before = await countRows(ctx, 'audit_log');
    await send(ctx, 'POST', `${A}/${p.id}/publish`, ctx.cookies.admin); // no image
    await send(ctx, 'PATCH', `${A}/${p.id}`, ctx.cookies.admin, { platform: 'mt3' });
    await send(ctx, 'POST', `${A}/${p.id}/archive`, ctx.cookies.free);
    expect(await countRows(ctx, 'audit_log')).toBe(before);
  });
});

describe('keeping the catalogue separate from purchasing', () => {
  it('purchases, downloads and licences live in their own modules; orders and carts still do not exist', async () => {
    const tables = (await row<{ table_name: string }>(ctx, "select table_name from information_schema.tables where table_schema = 'public'")).map((t) => t.table_name);
    expect(tables.filter((t) => /order|cart/.test(t))).toEqual([]);
    // The catalogue routes themselves stay read-only: these never existed there and must not appear.
    for (const url of ['/api/marketplace/orders', '/api/marketplace/products/licenses', '/api/marketplace/downloads']) {
      expect((await send(ctx, 'POST', url, ctx.cookies.admin, {})).statusCode, url).toBe(404);
    }
    // A listing with no file to deliver is not for sale, and the public record never carries file or storage details.
    const p = await publishedProduct(ctx, { name: 'Not For Sale Yet', availability: 'available' });
    const detail = (await get(ctx, `/api/marketplace/products/${p.slug}`)).json().product;
    expect(detail.purchasable).toBe(false);
    expect(JSON.stringify(detail)).not.toMatch(/storage|sha256|files/);
  });
});
