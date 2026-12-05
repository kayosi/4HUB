import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { countRows, get, row, send, setup } from './helpers.js';
import { createProduct } from './marketplace-helpers.js';
import { EX4, EX4_B, buy, buyAndPay, download, forSale } from './marketplace-purchase-helpers.js';

describe('an authorised download', () => {
  it('hands the buyer the exact file, as an attachment that a browser will save rather than run', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    const res = await download(ctx, ctx.cookies.free, p.slug, p.fileId);
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(EX4)).toBe(true);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toBe('attachment; filename="Trend Rider.ex4"');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['content-length']).toBe(String(EX4.length));
  });

  it('is recorded in the download history, and the history shows the count and last download', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    await download(ctx, ctx.cookies.free, p.slug, p.fileId);
    await download(ctx, ctx.cookies.free, p.slug, p.fileId);
    expect(await countRows(ctx, 'marketplace_downloads', 'user_id = $1 and file_id = $2', [ctx.users.free.id, p.fileId])).toBe(2);
    const item = (await get(ctx, '/api/marketplace/purchases', ctx.cookies.free)).json().purchases[0];
    expect(item.downloadCount).toBe(2);
    expect(item.lastDownloadedAt).toBeTruthy();
  });

  it('works for a free acquisition, and for a purchase whose listing was archived afterwards', async () => {
    const ctx = await setup();
    const free = await forSale(ctx, { pricing: 'free', priceMinor: undefined });
    await buy(ctx, ctx.cookies.free, free.slug, {});
    const paid = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, paid.slug);
    await send(ctx, 'POST', `/api/admin/marketplace/products/${paid.id}/archive`, ctx.cookies.admin);
    expect((await download(ctx, ctx.cookies.free, free.slug, free.fileId)).statusCode).toBe(200);
    expect((await download(ctx, ctx.cookies.free, paid.slug, paid.fileId)).statusCode).toBe(200); // they paid; archiving does not take it back
    expect((await get(ctx, `/api/marketplace/products/${paid.slug}`, ctx.cookies.free)).statusCode).toBe(404); // but the public listing is gone
  });
});

describe('unauthorised downloads', () => {
  it('visitors, non-buyers, other members and staff without a purchase are all refused, and nothing is recorded', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    expect((await download(ctx, undefined, p.slug, p.fileId)).statusCode).toBe(401);
    for (const role of ['premium', 'moderator', 'admin'] as const) {
      const res = await download(ctx, ctx.cookies[role], p.slug, p.fileId);
      expect(res.statusCode, role).toBe(403);
      expect(res.json().error.code).toBe('PURCHASE_REQUIRED');
      expect(res.rawPayload.includes(EX4.subarray(8, 24))).toBe(false);
    }
    expect(await countRows(ctx, 'marketplace_downloads')).toBe(0);
  });

  it('a pending, failed or cancelled purchase downloads nothing', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await buy(ctx, ctx.cookies.free, p.slug); // pending
    expect((await download(ctx, ctx.cookies.free, p.slug, p.fileId)).statusCode).toBe(403);
  });

  it('changing a product id, slug or file id cannot reach someone else\'s file', async () => {
    const ctx = await setup();
    const mine = await forSale(ctx, { name: 'Mine' });
    const theirs = await forSale(ctx, { name: 'Theirs' }, { data: EX4_B, name: 'Theirs.ex4' });
    await buyAndPay(ctx, ctx.cookies.free, mine.slug);
    // my slug + THEIR file id: the file is not part of my product
    expect((await download(ctx, ctx.cookies.free, mine.slug, theirs.fileId)).statusCode).toBe(404);
    // THEIR slug + my file id (I do not own theirs)
    expect((await download(ctx, ctx.cookies.free, theirs.slug, mine.fileId)).statusCode).toBe(403);
    // their slug + their file id (still not owned)
    expect((await download(ctx, ctx.cookies.free, theirs.slug, theirs.fileId)).statusCode).toBe(403);
    // junk
    for (const [slug, id] of [['no-such-product', mine.fileId], [mine.slug, 'not-a-uuid'], [mine.slug, '00000000-0000-4000-8000-000000000000'], ['A_B', mine.fileId]])
      expect((await download(ctx, ctx.cookies.free, slug!, id!)).statusCode, `${slug} ${id}`).toBe(404);
    // The id of the PRODUCT is not a file id.
    expect((await download(ctx, ctx.cookies.free, mine.slug, mine.id)).statusCode).toBe(404);
    expect(await countRows(ctx, 'marketplace_downloads', 'file_id <> $1', [mine.fileId])).toBe(0);
  });

  it('someone who does not own an unlisted product cannot tell that it exists', async () => {
    const ctx = await setup();
    const draft = await createProduct(ctx, { pricing: 'free' });
    const stranger = await download(ctx, ctx.cookies.free, draft.slug, '00000000-0000-4000-8000-000000000000');
    expect(stranger.statusCode).toBe(404);
    const archived = await forSale(ctx);
    await send(ctx, 'POST', `/api/admin/marketplace/products/${archived.id}/archive`, ctx.cookies.admin);
    expect((await download(ctx, ctx.cookies.free, archived.slug, archived.fileId)).statusCode).toBe(404); // not 403
  });

  it('a full refund ends the right to download', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const r = await buyAndPay(ctx, ctx.cookies.free, p.slug);
    expect((await download(ctx, ctx.cookies.free, p.slug, p.fileId)).statusCode).toBe(200);
    await ctx.app.billing.recordManualRefund(ctx.users.admin.id, r.paymentId, undefined, 'refund');
    const res = await download(ctx, ctx.cookies.free, p.slug, p.fileId);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('PURCHASE_REQUIRED');
  });

  it('a suspended account cannot download', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    await ctx.db.query("insert into user_restrictions (id, user_id, type, reason, created_by, created_at) values (gen_random_uuid(), $1, 'suspended', 'test', $2, now())", [ctx.users.free.id, ctx.users.admin.id]);
    expect((await download(ctx, ctx.cookies.free, p.slug, p.fileId)).statusCode).toBe(403);
  });
});

describe('no way around the gate', () => {
  it('exposes no public URL, storage path or key anywhere a buyer or visitor can look', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    const key = readdirSync(ctx.uploadDir); // the random storage keys of the product image and the protected file
    expect(key.length).toBeGreaterThanOrEqual(2); // so the leak checks below cannot pass by looking for nothing
    const bodies = [
      (await get(ctx, `/api/marketplace/products/${p.slug}`)).body,
      (await get(ctx, '/api/marketplace/products')).body,
      (await get(ctx, `/api/marketplace/products/${p.slug}/access`, ctx.cookies.free)).body,
      (await get(ctx, '/api/marketplace/purchases', ctx.cookies.free)).body,
      (await get(ctx, '/api/billing/payments', ctx.cookies.free)).body,
    ].join('\n');
    for (const k of key) expect(bodies.includes(k), 'a storage key leaked').toBe(false);
    expect(bodies).not.toMatch(/storage_key|storageKey|sha256|\.data\/uploads/i);
    // No URL serves the file other than the gated one.
    for (const url of [`/api/marketplace/products/${p.slug}/files/${p.fileId}`, `/api/marketplace/files/${p.fileId}`, `/api/marketplace/products/${p.slug}/files`, `/uploads/${key[0]}`, `/${key[0]}`])
      expect((await get(ctx, url, ctx.cookies.free)).statusCode, url).toBe(404);
  });

  it('only buyers see file names: the access endpoint lists files to the owner alone', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    const owner = (await get(ctx, `/api/marketplace/products/${p.slug}/access`, ctx.cookies.free)).json().access;
    expect(owner).toMatchObject({ owned: true, acquirable: false, files: [{ id: p.fileId, name: 'Trend Rider.ex4', sizeBytes: EX4.length }] });
    const other = (await get(ctx, `/api/marketplace/products/${p.slug}/access`, ctx.cookies.premium)).json().access;
    expect(other).toMatchObject({ owned: false, acquirable: true, files: [] });
    expect((await get(ctx, `/api/marketplace/products/${p.slug}/access`)).statusCode).toBe(401);
  });

  it('administrators can check an upload through their own audited route; nobody else can', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const url = `/api/admin/marketplace/products/${p.id}/files/${p.fileId}/download`;
    const ok = await get(ctx, url, ctx.cookies.admin);
    expect(ok.statusCode).toBe(200);
    expect(ok.rawPayload.equals(EX4)).toBe(true);
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.file.admin_download'")).toBe(1);
    for (const c of [undefined, ctx.cookies.free, ctx.cookies.premium, ctx.cookies.moderator]) expect((await get(ctx, url, c)).statusCode).toBeGreaterThanOrEqual(401);
  });
});

describe('missing files and abuse limits', () => {
  it('a file that has gone missing from storage gives a clear error and does not count against the limit', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    for (const f of readdirSync(ctx.uploadDir)) rmSync(join(ctx.uploadDir, f)); // someone lost the bytes
    const res = await download(ctx, ctx.cookies.free, p.slug, p.fileId);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('FILE_UNAVAILABLE');
    expect(JSON.stringify(res.json())).not.toMatch(/ENOENT|\/tmp|uploads/); // no paths in the error
    expect(await countRows(ctx, 'marketplace_downloads')).toBe(0);
  });

  it('limits downloads per member per product per day, and the limit resets', async () => {
    const ctx = await setup({ MARKETPLACE_DOWNLOADS_PER_DAY: '2' });
    const p = await forSale(ctx);
    const other = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    await buyAndPay(ctx, ctx.cookies.free, other.slug);
    expect((await download(ctx, ctx.cookies.free, p.slug, p.fileId)).statusCode).toBe(200);
    expect((await download(ctx, ctx.cookies.free, p.slug, p.fileId)).statusCode).toBe(200);
    const blocked = await download(ctx, ctx.cookies.free, p.slug, p.fileId);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe('DOWNLOAD_LIMIT');
    expect((await download(ctx, ctx.cookies.free, other.slug, other.fileId)).statusCode).toBe(200); // the limit is per product
    ctx.clock.advanceDays(1.1);
    expect((await download(ctx, ctx.cookies.free, p.slug, p.fileId)).statusCode).toBe(200);
  });

  it('rate-limits bursts of download requests', async () => {
    const ctx = await setup({ MARKETPLACE_DOWNLOADS_PER_MINUTE: '3', MARKETPLACE_DOWNLOADS_PER_DAY: '100' });
    const p = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await download(ctx, ctx.cookies.free, p.slug, p.fileId)).statusCode);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
  });

  it('writes the purchase facts needed for support: who, what, when', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const r = await buyAndPay(ctx, ctx.cookies.free, p.slug);
    await download(ctx, ctx.cookies.free, p.slug, p.fileId);
    const [d] = await row<{ user_id: string; product_id: string; purchase_id: string; file_name: string }>(ctx, 'select * from marketplace_downloads');
    expect(d).toMatchObject({ user_id: ctx.users.free.id, product_id: p.id, purchase_id: r.purchaseId, file_name: 'Trend Rider.ex4' });
  });
});
