import { beforeAll, describe, expect, it } from 'vitest';
import { get, multipart, row, send, setup, countRows, type Ctx } from './helpers.js';
import { JPEG, PNG, WEBP, createProduct, publishedProduct, upload, type Product } from './marketplace-helpers.js';

let ctx: Ctx;
const A = '/api/admin/marketplace/products';
const imgs = (productId: string) => row<{ id: string; storage_key: string; content_type: string; position: number; alt_text: string }>(
  ctx, 'select * from marketplace_product_images where product_id = $1 order by position asc, created_at asc, id asc', [productId]);
const imageUrl = (slug: string, id: string) => `/api/marketplace/products/${slug}/images/${id}`;
/** A byte string that starts with a real PNG signature but is padded to `bytes` long. */
const bigPng = (bytes: number) => Buffer.concat([PNG, Buffer.alloc(Math.max(0, bytes - PNG.length), 0x20)]);
beforeAll(async () => { ctx = await setup(); });

describe('accepting images', () => {
  it.each([['PNG', PNG, 'image/png'], ['JPEG', JPEG, 'image/jpeg'], ['WebP', WEBP, 'image/webp']] as const)('accepts a real %s and stores it privately under a random key', async (_n, data, type) => {
    const p = await createProduct(ctx);
    const before = ctx.storedFiles().length;
    const res = await upload(ctx, p.id, [{ data }]);
    expect(res.statusCode).toBe(201);
    const [img] = await imgs(p.id);
    expect(img).toMatchObject({ content_type: type, position: 0 });
    expect(ctx.storedFiles()).toHaveLength(before + 1);
    expect(ctx.storedFiles()).toContain(img!.storage_key);
    expect(res.json().product.images).toHaveLength(1);
    expect(res.body).not.toContain(img!.storage_key); // the storage key never leaves the server
  });

  it('uploads several images in one request, in order', async () => {
    const p = await createProduct(ctx);
    expect((await upload(ctx, p.id, [{ data: PNG }, { data: JPEG }, { data: WEBP }])).statusCode).toBe(201);
    expect((await imgs(p.id)).map((i) => [i.content_type, i.position])).toEqual([['image/png', 0], ['image/jpeg', 1], ['image/webp', 2]]);
  });

  it('adds to existing images in later uploads', async () => {
    const p = await createProduct(ctx);
    await upload(ctx, p.id, [{ data: PNG }]);
    await upload(ctx, p.id, [{ data: JPEG }]);
    expect((await imgs(p.id)).map((i) => i.position)).toEqual([0, 1]);
  });

  it('decides the type from the bytes: a PNG named .exe with a text/html header is stored and served as a PNG', async () => {
    const p = await createProduct(ctx);
    expect((await upload(ctx, p.id, [{ data: PNG, name: 'installer.exe', type: 'text/html' }])).statusCode).toBe(201);
    expect((await imgs(p.id))[0]!.content_type).toBe('image/png');
  });

  it('never uses the uploaded file name: path tricks cannot reach storage', async () => {
    const p = await createProduct(ctx);
    const res = await upload(ctx, p.id, [{ data: PNG, name: '../../../etc/passwd.png' }]);
    expect(res.statusCode).toBe(201);
    expect(res.body).not.toContain('passwd');
    expect(ctx.storedFiles().some((f) => f.includes('passwd') || f.includes('..') || f.includes('/'))).toBe(false);
    expect((await imgs(p.id))[0]!.storage_key).toMatch(/^[0-9a-f-]{20,}/i);
  });
});

describe('rejecting anything that is not a PNG, JPEG or WebP', () => {
  const cases: [string, Buffer, string?, string?][] = [
    ['a GIF', Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!\xf9\x04\x01\x00\x00\x00\x00,', 'binary')],
    ['an SVG (script-capable)', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'logo.svg', 'image/svg+xml'],
    ['a PDF', Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'), 'doc.pdf', 'application/pdf'],
    ['an HTML page named like an image', Buffer.from('<!doctype html><html><script>alert(document.cookie)</script></html>'), 'shot.png', 'image/png'],
    ['plain text claiming to be a JPEG', Buffer.from('this is definitely not a picture at all, sorry'), 'photo.jpg', 'image/jpeg'],
    ['a Windows executable', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64, 0x90)]), 'setup.exe', 'application/octet-stream'],
    ['a PHP script', Buffer.from('<?php system($_GET["c"]); ?>'), 'shell.php.png', 'image/png'],
    ['a zip archive', Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(40)]), 'a.zip', 'application/zip'],
    ['an empty file', Buffer.alloc(0), 'empty.png', 'image/png'],
    ['a file with only half a PNG signature', Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'half.png', 'image/png'],
    ['a RIFF file that is not WebP (a WAV)', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(16)]), 'a.webp', 'image/webp'],
  ];
  it.each(cases)('rejects %s, storing nothing', async (_label, data, name, type) => {
    const p = await createProduct(ctx);
    const files = ctx.storedFiles().length;
    const res = await upload(ctx, p.id, [{ data, ...(name ? { name } : {}), ...(type ? { type } : {}) }]);
    expect(res.statusCode).toBe(400);
    expect(await countRows(ctx, 'marketplace_product_images', 'product_id = $1', [p.id])).toBe(0);
    expect(ctx.storedFiles()).toHaveLength(files);
  });

  it('rejects the whole request if any one file is bad, leaving no file and no row behind', async () => {
    const p = await createProduct(ctx);
    const files = ctx.storedFiles().length;
    const res = await upload(ctx, p.id, [{ data: PNG }, { data: JPEG }, { data: Buffer.from('<html>nope</html>'), name: 'x.png' }]);
    expect(res.statusCode).toBe(400);
    expect(await countRows(ctx, 'marketplace_product_images', 'product_id = $1', [p.id])).toBe(0);
    expect(ctx.storedFiles()).toHaveLength(files);
  });

  it('rejects a request that is not multipart, or has no file in it', async () => {
    const p = await createProduct(ctx);
    const json = await ctx.app.inject({ method: 'POST', url: `${A}/${p.id}/images`, headers: { cookie: ctx.cookies.admin, 'content-type': 'application/json' }, payload: '{}' });
    expect(json.statusCode).toBe(400);
    const m = multipart([]);
    const empty = await ctx.app.inject({ method: 'POST', url: `${A}/${p.id}/images`, payload: m.payload, headers: { ...m.headers, cookie: ctx.cookies.admin } });
    expect(empty.statusCode).toBe(400);
    expect(await countRows(ctx, 'marketplace_product_images', 'product_id = $1', [p.id])).toBe(0);
  });

  it('returns 404 for an unknown or malformed product', async () => {
    const files = ctx.storedFiles().length;
    for (const id of ['nope', '00000000-0000-4000-8000-000000000000']) expect((await upload(ctx, id)).statusCode).toBe(404);
    expect(ctx.storedFiles()).toHaveLength(files); // nothing was stored for a product that does not exist
  });
});

describe('limits', () => {
  it('rejects a file over the size limit with 413 and keeps nothing', async () => {
    const own = await setup({ MAX_UPLOAD_MB: '1' });
    const p = await createProduct(own);
    const res = await upload(own, p.id, [{ data: bigPng(2 * 1024 * 1024) }]);
    expect(res.statusCode).toBe(413);
    expect(await countRows(own, 'marketplace_product_images', 'product_id = $1', [p.id])).toBe(0);
    expect(own.storedFiles()).toHaveLength(0);
    expect((await upload(own, p.id, [{ data: bigPng(512 * 1024) }])).statusCode).toBe(201); // a file within the limit is fine
  });

  it('allows at most 8 images per product, rejecting a batch that would exceed it as a whole', async () => {
    const own = await setup();
    const p = await createProduct(own);
    expect((await upload(own, p.id, Array.from({ length: 5 }, () => ({ data: PNG })))).statusCode).toBe(201);
    const over = await upload(own, p.id, Array.from({ length: 4 }, () => ({ data: JPEG }))); // 5 + 4 = 9
    expect(over.statusCode).toBe(400);
    expect(over.json().error.message).toMatch(/at most 8/);
    expect(await countRows(own, 'marketplace_product_images', 'product_id = $1', [p.id])).toBe(5); // nothing from the failed batch
    expect(own.storedFiles()).toHaveLength(5);
    expect((await upload(own, p.id, Array.from({ length: 3 }, () => ({ data: JPEG })))).statusCode).toBe(201); // exactly 8
    expect((await upload(own, p.id, [{ data: PNG }])).statusCode).toBe(400);
  });

  it('rejects more files in one request than the server accepts, storing none', async () => {
    const own = await setup();
    const p = await createProduct(own);
    const res = await upload(own, p.id, Array.from({ length: 7 }, () => ({ data: PNG })));
    expect([400, 413]).toContain(res.statusCode);
    expect(await countRows(own, 'marketplace_product_images', 'product_id = $1', [p.id])).toBe(0);
    expect(own.storedFiles()).toHaveLength(0);
  });
});

describe('serving images', () => {
  let live: Product; let liveImg: string; let draft: Product; let draftImg: string;
  beforeAll(async () => {
    live = await publishedProduct(ctx, { name: 'Serving Live Bot' });
    liveImg = (await imgs(live.id))[0]!.id;
    draft = await createProduct(ctx, { name: 'Serving Draft Bot' });
    await upload(ctx, draft.id, [{ data: JPEG }]);
    draftImg = (await imgs(draft.id))[0]!.id;
  });

  it('serves a published product\'s image to anyone, with protective headers and the exact bytes', async () => {
    for (const cookie of [undefined, ctx.cookies.free, ctx.cookies.moderator]) {
      const res = await get(ctx, imageUrl(live.slug, liveImg), cookie);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('image/png');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-security-policy']).toContain("default-src 'none'");
      expect(res.headers['content-disposition']).toBe('inline');
      expect(res.headers['cache-control']).toMatch(/public/);
      expect(Buffer.compare(res.rawPayload, PNG)).toBe(0);
    }
  });

  it('keeps a draft\'s images from the public, and shows them only to administrators, uncached', async () => {
    for (const cookie of [undefined, ctx.cookies.free, ctx.cookies.premium, ctx.cookies.moderator]) {
      expect((await get(ctx, imageUrl(draft.slug, draftImg), cookie)).statusCode).toBe(404);
    }
    const admin = await get(ctx, imageUrl(draft.slug, draftImg), ctx.cookies.admin);
    expect(admin.statusCode).toBe(200);
    expect(admin.headers['content-type']).toBe('image/jpeg');
    expect(admin.headers['cache-control']).toMatch(/private/);
    expect(admin.headers['cache-control']).toMatch(/no-store/);
  });

  it('only ever finds an image through its own product', async () => {
    const other = await publishedProduct(ctx, { name: 'Serving Other Bot' });
    expect((await get(ctx, imageUrl(other.slug, liveImg))).statusCode).toBe(404); // right image id, wrong product
    expect((await get(ctx, imageUrl(live.slug, draftImg))).statusCode).toBe(404); // a draft's image through a published product
    for (const id of ['nope', '00000000-0000-4000-8000-000000000000']) expect((await get(ctx, imageUrl(live.slug, id))).statusCode).toBe(404);
    expect((await get(ctx, imageUrl('no-such-product', liveImg))).statusCode).toBe(404);
  });

  it('stops serving an image the moment its product is archived', async () => {
    const p = await publishedProduct(ctx, { name: 'Serving Archived Bot' });
    const id = (await imgs(p.id))[0]!.id;
    expect((await get(ctx, imageUrl(p.slug, id))).statusCode).toBe(200);
    await send(ctx, 'POST', `${A}/${p.id}/archive`, ctx.cookies.admin);
    expect((await get(ctx, imageUrl(p.slug, id))).statusCode).toBe(404);
  });
});

describe('managing images', () => {
  it('describes images for people who cannot see them, with a safe fallback', async () => {
    const p = await publishedProduct(ctx, { name: 'Alt Text Bot' });
    const id = (await imgs(p.id))[0]!.id;
    expect((await get(ctx, `/api/marketplace/products/${p.slug}`)).json().product.images[0].altText).toBe('Alt Text Bot screenshot 1');
    const res = await send(ctx, 'PATCH', `${A}/${p.id}/images/${id}`, ctx.cookies.admin, { altText: '  Dashboard showing open trades  ' });
    expect(res.statusCode).toBe(200);
    expect((await get(ctx, `/api/marketplace/products/${p.slug}`)).json().product.images[0].altText).toBe('Dashboard showing open trades');
    await send(ctx, 'PATCH', `${A}/${p.id}/images/${id}`, ctx.cookies.admin, { altText: '' });
    expect((await get(ctx, `/api/marketplace/products/${p.slug}`)).json().product.images[0].altText).toBe('Alt Text Bot screenshot 1'); // cleared: fallback again
  });

  it('keeps markup in alt text as inert text', async () => {
    const p = await publishedProduct(ctx, { name: 'Inert Alt Bot' });
    const id = (await imgs(p.id))[0]!.id;
    const evil = '<img src=x onerror=alert(1)> "quoted" & done';
    await send(ctx, 'PATCH', `${A}/${p.id}/images/${id}`, ctx.cookies.admin, { altText: evil });
    const res = await get(ctx, `/api/marketplace/products/${p.slug}`);
    expect(res.json().product.images[0].altText).toBe(evil);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
  });

  it.each([
    ['alt text too long', { altText: 'x'.repeat(151) }], ['alt text with control characters', { altText: 'bad\u0007' }], ['empty body', {}],
    ['makeCover false', { makeCover: false }], ['unknown field', { altText: 'ok', storageKey: 'steal' }], ['position supplied', { position: 0 }],
  ])('rejects %s', async (_l, body) => {
    const p = await publishedProduct(ctx);
    const id = (await imgs(p.id))[0]!.id;
    expect((await send(ctx, 'PATCH', `${A}/${p.id}/images/${id}`, ctx.cookies.admin, body)).statusCode).toBe(400);
  });

  it('makes any image the cover, keeping the others in order, and the product card follows', async () => {
    const p = await createProduct(ctx, { name: 'Cover Change Bot' });
    await upload(ctx, p.id, [{ data: PNG }, { data: JPEG }, { data: WEBP }]);
    await send(ctx, 'POST', `${A}/${p.id}/publish`, ctx.cookies.admin);
    const [a, b, c] = await imgs(p.id);
    const res = await send(ctx, 'PATCH', `${A}/${p.id}/images/${c!.id}`, ctx.cookies.admin, { makeCover: true });
    expect(res.statusCode).toBe(200);
    expect((await imgs(p.id)).map((i) => i.id)).toEqual([c!.id, a!.id, b!.id]);
    const card = ((await get(ctx, '/api/marketplace/products?q=cover+change')).json().products as { cover: { url: string } }[])[0]!;
    expect(card.cover.url).toBe(imageUrl(p.slug, c!.id));
  });

  it('removes an image together with its file', async () => {
    const p = await createProduct(ctx);
    await upload(ctx, p.id, [{ data: PNG }, { data: JPEG }]);
    const [first, second] = await imgs(p.id);
    const files = ctx.storedFiles().length;
    expect((await send(ctx, 'DELETE', `${A}/${p.id}/images/${first!.id}`, ctx.cookies.admin)).statusCode).toBe(204);
    expect((await imgs(p.id)).map((i) => i.id)).toEqual([second!.id]);
    expect(ctx.storedFiles()).toHaveLength(files - 1);
    expect(ctx.storedFiles()).not.toContain(first!.storage_key);
    expect(ctx.storedFiles()).toContain(second!.storage_key);
  });

  it('cannot reach another product\'s image through this product', async () => {
    const a = await createProduct(ctx); const b = await createProduct(ctx);
    await upload(ctx, a.id); await upload(ctx, b.id);
    const bImg = (await imgs(b.id))[0]!;
    expect((await send(ctx, 'DELETE', `${A}/${a.id}/images/${bImg.id}`, ctx.cookies.admin)).statusCode).toBe(404);
    expect((await send(ctx, 'PATCH', `${A}/${a.id}/images/${bImg.id}`, ctx.cookies.admin, { altText: 'hijack' })).statusCode).toBe(404);
    expect(await imgs(b.id)).toHaveLength(1);
    expect(ctx.storedFiles()).toContain(bImg.storage_key);
  });

  it('will not remove the last image of a published listing, but will from a draft or when another remains', async () => {
    const live = await publishedProduct(ctx, { name: 'Last Image Bot' });
    const only = (await imgs(live.id))[0]!;
    const refused = await send(ctx, 'DELETE', `${A}/${live.id}/images/${only.id}`, ctx.cookies.admin);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe('PRODUCT_NEEDS_IMAGE');
    expect(await imgs(live.id)).toHaveLength(1);
    expect(ctx.storedFiles()).toContain(only.storage_key);

    await upload(ctx, live.id, [{ data: JPEG }]);
    expect((await send(ctx, 'DELETE', `${A}/${live.id}/images/${only.id}`, ctx.cookies.admin)).statusCode).toBe(204); // another remains

    const draft = await createProduct(ctx);
    await upload(ctx, draft.id);
    expect((await send(ctx, 'DELETE', `${A}/${draft.id}/images/${(await imgs(draft.id))[0]!.id}`, ctx.cookies.admin)).statusCode).toBe(204);
  });

  it('audits adding, changing and removing images', async () => {
    const p = await createProduct(ctx);
    await upload(ctx, p.id, [{ data: PNG }, { data: JPEG }]);
    const [first] = await imgs(p.id);
    await send(ctx, 'PATCH', `${A}/${p.id}/images/${first!.id}`, ctx.cookies.admin, { altText: 'A chart' });
    await send(ctx, 'DELETE', `${A}/${p.id}/images/${first!.id}`, ctx.cookies.admin);
    const log = await row<{ action: string; actor_id: string; data: Record<string, unknown> }>(ctx, "select action, actor_id, data from audit_log where entity_id = $1 and action like 'marketplace.product.image%' order by action", [p.id]);
    expect(log.map((l) => l.action)).toEqual(['marketplace.product.image_removed', 'marketplace.product.image_updated', 'marketplace.product.images_added']);
    expect(log.every((l) => l.actor_id === ctx.users.admin.id)).toBe(true);
    expect(log.find((l) => l.action === 'marketplace.product.images_added')!.data).toMatchObject({ count: 2 });
    expect(JSON.stringify(log)).not.toContain(first!.storage_key);
  });
});
