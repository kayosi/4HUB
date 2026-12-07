import { describe, expect, it } from 'vitest';
import { countRows, get, row, send, setup, type Ctx } from './helpers.js';
import { createProduct } from './marketplace-helpers.js';
import { EX4, EX4_B, V, buy, buyAndPay, download, forSale, isoDay, newVersion, release, uploadVersionFiles, versionsOf } from './marketplace-purchase-helpers.js';

const status = async (ctx: Ctx, id: string) => (await row<{ status: string; published_at: Date | null }>(ctx, 'select status, published_at from marketplace_versions where id = $1', [id]))[0]!;
const listingVersion = async (ctx: Ctx, productId: string) => (await row<{ version: string }>(ctx, 'select version from marketplace_products where id = $1', [productId]))[0]!.version;
const audits = (ctx: Ctx, action: string, id: string) => countRows(ctx, 'audit_log', 'action = $1 and entity_id = $2', [`marketplace.version.${action}`, id]);

describe('who may manage versions', () => {
  it('only administrators', async () => {
    const ctx = await setup();
    const p = await createProduct(ctx);
    const r = await release(ctx, p.id, {}, { publish: false });
    const calls: [string, string, unknown?][] = [
      ['GET', `${V}/products/${p.id}/versions`], ['POST', `${V}/products/${p.id}/versions`, { version: '2.0', releaseDate: isoDay(ctx) }],
      ['PATCH', `${V}/versions/${r.id}`, { releaseNotes: 'x' }], ['POST', `${V}/versions/${r.id}/publish`], ['POST', `${V}/versions/${r.id}/withdraw`, { note: 'nope' }], ['DELETE', `${V}/versions/${r.id}`],
    ];
    for (const [method, url, body] of calls) {
      expect((await ctx.app.inject({ method: method as 'GET', url, payload: body as object | undefined })).statusCode, `visitor ${method} ${url}`).toBe(401);
      for (const role of ['free', 'premium', 'moderator'] as const)
        expect((await ctx.app.inject({ method: method as 'GET', url, headers: { cookie: ctx.cookies[role] }, payload: body as object | undefined })).statusCode, `${role} ${method} ${url}`).toBe(403);
    }
    expect((await status(ctx, r.id)).status).toBe('draft');
  });
});

describe('creating and editing versions', () => {
  it('creates a draft with the details given and audits it', async () => {
    const ctx = await setup();
    const p = await createProduct(ctx);
    const res = await newVersion(ctx, p.id, { version: 'v2.0.1', releaseDate: '2026-02-01', releaseNotes: 'Line one\nLine two', platformNotes: 'MT5 build 3800+' });
    expect(res.statusCode).toBe(201);
    expect(res.json().version).toMatchObject({ version: 'v2.0.1', releaseDate: '2026-02-01', releaseNotes: 'Line one\nLine two', platformNotes: 'MT5 build 3800+', status: 'draft', files: [], isLatest: false });
    expect(await audits(ctx, 'created', res.json().version.id)).toBe(1);
  });

  it.each([
    [{ version: 'banana' }, 'a bad version number'], [{ version: '' }, 'no version'], [{ releaseDate: '2026/01/01' }, 'a badly formatted date'], [{ releaseDate: '2026-13-45' }, 'an impossible date'],
    [{ releaseDate: '1999-01-01' }, 'a date before 2000'], [{ releaseDate: '2999-01-01' }, 'a future release date'], [{ releaseNotes: 'x'.repeat(5001) }, 'overlong notes'],
    [{ platformNotes: 'x'.repeat(201) }, 'overlong platform notes'], [{ releaseNotes: 'bad\u0000text' }, 'control characters'],
    [{ status: 'published' }, 'a client-supplied status'], [{ productId: 'x' }, 'a client-supplied product id'], [{ publishedAt: '2026-01-01' }, 'a client-supplied publish date'],
  ] as [Record<string, unknown>, string][])('rejects %j (%s)', async (over) => {
    const ctx = await setup();
    const p = await createProduct(ctx);
    expect((await newVersion(ctx, p.id, over)).statusCode).toBe(400);
    expect(await countRows(ctx, 'marketplace_versions')).toBe(0);
  });

  it('refuses a duplicate version number, treating "v1.2" and "1.2" as the same, and unknown products', async () => {
    const ctx = await setup();
    const p = await createProduct(ctx);
    const other = await createProduct(ctx);
    expect((await newVersion(ctx, p.id, { version: '1.2' })).statusCode).toBe(201);
    for (const v of ['1.2', 'v1.2']) { const r = await newVersion(ctx, p.id, { version: v }); expect(r.statusCode, v).toBe(409); expect(r.json().error.code).toBe('VERSION_EXISTS'); }
    expect((await newVersion(ctx, other.id, { version: '1.2' })).statusCode).toBe(201); // numbers are per product
    expect((await newVersion(ctx, '00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    expect((await newVersion(ctx, 'not-a-uuid')).statusCode).toBe(404);
  });

  it('a draft can change everything; a published version can only have its notes corrected', async () => {
    const ctx = await setup();
    const p = await createProduct(ctx);
    const r = await release(ctx, p.id, { version: '1.0.0' }, { publish: false });
    const patch = (body: unknown) => send(ctx, 'PATCH', `${V}/versions/${r.id}`, ctx.cookies.admin, body);
    expect((await patch({ version: '1.0.1', releaseDate: isoDay(ctx, 3), releaseNotes: 'new notes', platformNotes: 'new platform' })).json().version).toMatchObject({ version: '1.0.1', releaseDate: isoDay(ctx, 3), releaseNotes: 'new notes', platformNotes: 'new platform' });
    expect((await patch({})).statusCode).toBe(400);
    expect((await patch({ status: 'published' })).statusCode).toBe(400);
    await send(ctx, 'POST', `${V}/versions/${r.id}/publish`, ctx.cookies.admin);
    expect((await patch({ releaseNotes: 'corrected typo' })).statusCode).toBe(200);
    for (const locked of [{ version: '9.9' }, { releaseDate: isoDay(ctx, 1) }]) { const res = await patch(locked); expect(res.statusCode).toBe(409); expect(res.json().error.code).toBe('VERSION_LOCKED'); }
    expect((await versionsOf(ctx, p.slug)).statusCode).toBe(404); // draft product, not visible
    expect(await audits(ctx, 'updated', r.id)).toBe(2);
    const other = await release(ctx, p.id, { version: '2.0.0' }, { publish: false });
    expect((await send(ctx, 'PATCH', `${V}/versions/${other.id}`, ctx.cookies.admin, { version: '1.0.1' })).statusCode).toBe(409); // collides on edit too
  });
});

describe('version files', () => {
  it('are stored privately, validated like every other upload, limited to five, and only change while a draft', async () => {
    const ctx = await setup();
    const p = await createProduct(ctx);
    const c = (await newVersion(ctx, p.id)).json().version.id as string;
    const bad = await uploadVersionFiles(ctx, c, [{ name: 'setup.exe', data: Buffer.from('MZ\x90\x00 program') }]);
    expect(bad.statusCode).toBe(400);
    expect(ctx.storedFiles()).toHaveLength(0);
    const ok = await uploadVersionFiles(ctx, c, [{ name: 'Rider.ex4', data: EX4 }, { name: 'Rider.mq4', data: Buffer.from('// source') }]);
    expect(ok.statusCode).toBe(201);
    expect(ok.json().version.files).toHaveLength(2);
    expect(ctx.storedFiles().every((f) => /^[a-f0-9]{48}$/.test(f))).toBe(true);
    expect((await uploadVersionFiles(ctx, c, [{ name: 'a.ex4', data: EX4 }, { name: 'b.ex4', data: EX4_B }, { name: 'c.ex5', data: EX4 }, { name: 'd.ex5', data: EX4_B }])).statusCode).toBe(400); // 2 + 4 > 5
    expect(await countRows(ctx, 'marketplace_product_files', 'version_id = $1', [c])).toBe(2);
    // a file of this version is not a product file: the product-level listing and delete route do not see it
    const [f] = ok.json().version.files as { id: string }[];
    expect((await get(ctx, `${V}/products/${p.id}/files`, ctx.cookies.admin)).json().files).toEqual([]);
    expect((await send(ctx, 'DELETE', `${V}/products/${p.id}/files/${f!.id}`, ctx.cookies.admin)).statusCode).toBe(404);
    // removing works on a draft, and must name a file of THIS version
    const other = (await newVersion(ctx, p.id, { version: '1.2.0' })).json().version.id as string;
    expect((await send(ctx, 'DELETE', `${V}/versions/${other}/files/${f!.id}`, ctx.cookies.admin)).statusCode).toBe(404);
    expect((await send(ctx, 'DELETE', `${V}/versions/${c}/files/${f!.id}`, ctx.cookies.admin)).statusCode).toBe(204);
    expect(ctx.storedFiles()).toHaveLength(1);
    // once published the files are frozen
    await send(ctx, 'POST', `${V}/versions/${c}/publish`, ctx.cookies.admin);
    const left = (await get(ctx, `${V}/products/${p.id}/versions`, ctx.cookies.admin)).json().versions.find((v: { id: string }) => v.id === c).files[0].id as string;
    for (const res of [await uploadVersionFiles(ctx, c, [{ name: 'late.ex4', data: EX4 }]), await send(ctx, 'DELETE', `${V}/versions/${c}/files/${left}`, ctx.cookies.admin)]) {
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('VERSION_LOCKED');
    }
    expect(ctx.storedFiles()).toHaveLength(1);
    expect(await audits(ctx, 'file_added', c)).toBe(1);
    expect(await audits(ctx, 'file_removed', c)).toBe(1);
  });
});

describe('publishing and withdrawing', () => {
  it('needs a file, is idempotent, and keeps the listing on its latest published release', async () => {
    const ctx = await setup();
    const p = await createProduct(ctx, { version: '1.0.0' });
    const empty = (await newVersion(ctx, p.id, { version: '1.5.0', releaseDate: isoDay(ctx, 40) })).json().version.id as string;
    const none = await send(ctx, 'POST', `${V}/versions/${empty}/publish`, ctx.cookies.admin);
    expect(none.statusCode).toBe(409);
    expect(none.json().error.code).toBe('VERSION_NO_FILES');
    const v2 = await release(ctx, p.id, { version: '2.0.0', releaseDate: isoDay(ctx, 10) });
    expect(await listingVersion(ctx, p.id)).toBe('2.0.0');
    expect((await send(ctx, 'POST', `${V}/versions/${v2.id}/publish`, ctx.cookies.admin)).statusCode).toBe(200); // again: harmless
    expect(await audits(ctx, 'published', v2.id)).toBe(1);
    await release(ctx, p.id, { version: '1.9.0', releaseDate: isoDay(ctx, 20) }); // an older release published later does not become "current"
    expect(await listingVersion(ctx, p.id)).toBe('2.0.0');
    const v3 = await release(ctx, p.id, { version: '3.0.0', releaseDate: isoDay(ctx, 1) });
    expect(await listingVersion(ctx, p.id)).toBe('3.0.0');
    const all = (await get(ctx, `${V}/products/${p.id}/versions`, ctx.cookies.admin)).json().versions as { version: string; isLatest: boolean; status: string }[];
    expect(all.map((v) => v.version)).toEqual(['3.0.0', '2.0.0', '1.9.0', '1.5.0']);
    expect(all.filter((v) => v.isLatest).map((v) => v.version)).toEqual(['3.0.0']);
    // withdrawing the latest hands "current" back to the previous release
    expect((await send(ctx, 'POST', `${V}/versions/${v3.id}/withdraw`, ctx.cookies.admin, { note: 'crashes on startup' })).json().version).toMatchObject({ status: 'withdrawn', withdrawNote: 'crashes on startup' });
    expect(await listingVersion(ctx, p.id)).toBe('2.0.0');
    expect((await send(ctx, 'POST', `${V}/versions/${v3.id}/publish`, ctx.cookies.admin)).json().version.status).toBe('published'); // reinstated
    expect(await listingVersion(ctx, p.id)).toBe('3.0.0');
  });

  it('withdrawal needs a reason, is idempotent, and applies only to published versions; only drafts can be deleted', async () => {
    const ctx = await setup();
    const p = await createProduct(ctx);
    const d = await release(ctx, p.id, { version: '1.0.0' }, { publish: false });
    const w = (id: string, note?: string) => send(ctx, 'POST', `${V}/versions/${id}/withdraw`, ctx.cookies.admin, note === undefined ? {} : { note });
    expect((await w(d.id, 'a reason')).statusCode).toBe(409); // a draft cannot be withdrawn
    await send(ctx, 'POST', `${V}/versions/${d.id}/publish`, ctx.cookies.admin);
    expect((await w(d.id)).statusCode).toBe(400);
    expect((await w(d.id, 'x')).statusCode).toBe(400);
    expect((await w(d.id, 'bad build')).statusCode).toBe(200);
    expect((await w(d.id, 'bad build')).statusCode).toBe(200);
    expect(await audits(ctx, 'withdrawn', d.id)).toBe(1);
    expect((await send(ctx, 'DELETE', `${V}/versions/${d.id}`, ctx.cookies.admin)).statusCode).toBe(409);
    const draft = await release(ctx, p.id, { version: '2.0.0' }, { publish: false });
    expect(ctx.storedFiles()).toHaveLength(2);
    expect((await send(ctx, 'DELETE', `${V}/versions/${draft.id}`, ctx.cookies.admin)).statusCode).toBe(204);
    expect(ctx.storedFiles()).toHaveLength(1); // the draft's bytes are gone with it
    expect(await countRows(ctx, 'marketplace_product_files', 'version_id = $1', [draft.id])).toBe(0);
    expect(await audits(ctx, 'deleted', draft.id)).toBe(1);
    expect(await countRows(ctx, 'audit_log', "action like 'marketplace.version.%' and actor_id = $1", [ctx.users.admin.id])).toBeGreaterThan(5);
  });
});

describe('what people see of the version history', () => {
  async function setupHistory() {
    const ctx = await setup();
    const p = await forSale(ctx);
    const old = await release(ctx, p.id, { version: '1.1.0', releaseDate: isoDay(ctx, 30), releaseNotes: 'First release' });
    const cur = await release(ctx, p.id, { version: '1.2.0', releaseDate: isoDay(ctx, 10), releaseNotes: 'Second release <b>bold</b>' });
    const bad = await release(ctx, p.id, { version: '1.3.0', releaseDate: isoDay(ctx, 2), releaseNotes: 'Broken release' });
    await send(ctx, 'POST', `${V}/versions/${bad.id}/withdraw`, ctx.cookies.admin, { note: 'internal: crash' });
    await release(ctx, p.id, { version: '1.4.0' }, { publish: false }); // a draft
    return { ctx, p, old, cur, bad };
  }

  it('visitors and non-owners see published releases with notes only: no files, no drafts, no withdrawn releases', async () => {
    const { ctx, p } = await setupHistory();
    for (const cookie of [undefined, ctx.cookies.premium]) {
      const r = (await versionsOf(ctx, p.slug, cookie)).json();
      expect(r.owned).toBe(false);
      expect(r.versions.map((v: { version: string }) => v.version)).toEqual(['1.2.0', '1.1.0']);
      expect(r.versions[0]).toMatchObject({ isLatest: true, status: 'published', releaseDate: isoDay(ctx, 10), releaseNotes: 'Second release <b>bold</b>' });
      expect(r.versions[1].isLatest).toBe(false); // superseded
      expect(JSON.stringify(r)).not.toMatch(/files|sha256|storage|internal: crash|withdraw/i);
    }
  });

  it('owners also see the files of each published release, and withdrawn releases without files or the internal reason', async () => {
    const { ctx, p, old, cur, bad } = await setupHistory();
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    const r = (await versionsOf(ctx, p.slug, ctx.cookies.free)).json();
    expect(r.owned).toBe(true);
    expect(r.versions.map((v: { version: string; status: string }) => `${v.version}:${v.status}`)).toEqual(['1.3.0:withdrawn', '1.2.0:published', '1.1.0:published']);
    const by = (id: string) => r.versions.find((v: { id: string }) => v.id === id);
    expect(by(cur.id).files).toEqual([{ id: cur.fileId, name: cur.fileName, sizeBytes: EX4_B.length }]);
    expect(by(old.id).files).toHaveLength(1);
    expect(by(bad.id).files).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/sha256|storage|internal: crash/i);
  });

  it('a draft listing is unknown to people who do not own it', async () => {
    const ctx = await setup();
    const p = await createProduct(ctx);
    expect((await versionsOf(ctx, p.slug, ctx.cookies.free)).statusCode).toBe(404);
    expect((await versionsOf(ctx, 'no-such-product')).statusCode).toBe(404);
  });
});

describe('downloading version files', () => {
  async function owned() {
    const ctx = await setup();
    const p = await forSale(ctx);
    const v1 = await release(ctx, p.id, { version: '1.1.0', releaseDate: isoDay(ctx, 30) }, { file: { data: EX4_B, name: 'Old.ex4' } });
    const v2 = await release(ctx, p.id, { version: '1.2.0', releaseDate: isoDay(ctx, 5) }, { file: { data: EX4, name: 'New.ex4' } });
    const buyer = await buyAndPay(ctx, ctx.cookies.free, p.slug);
    return { ctx, p, v1, v2, buyer };
  }

  it('owners get the exact file of any published release, including superseded ones', async () => {
    const { ctx, p, v1, v2 } = await owned();
    const a = await download(ctx, ctx.cookies.free, p.slug, v2.fileId);
    expect(a.statusCode).toBe(200);
    expect(a.rawPayload.equals(EX4)).toBe(true);
    expect(a.headers['content-disposition']).toBe('attachment; filename="New.ex4"');
    expect(a.headers['content-type']).toBe('application/octet-stream');
    const b = await download(ctx, ctx.cookies.free, p.slug, v1.fileId);
    expect(b.statusCode).toBe(200);
    expect(b.rawPayload.equals(EX4_B)).toBe(true);
    expect(await countRows(ctx, 'marketplace_downloads', 'user_id = $1', [ctx.users.free.id])).toBe(2);
  });

  it('everyone else is refused: visitors, non-owners, other products, and drafts for anyone', async () => {
    const { ctx, p, v2 } = await owned();
    expect((await download(ctx, undefined, p.slug, v2.fileId)).statusCode).toBe(401);
    for (const role of ['premium', 'moderator', 'admin'] as const) expect((await download(ctx, ctx.cookies[role], p.slug, v2.fileId)).statusCode, role).toBe(403);
    const other = await forSale(ctx, { name: 'Other Bot' });
    await buyAndPay(ctx, ctx.cookies.free, other.slug);
    expect((await download(ctx, ctx.cookies.free, other.slug, v2.fileId)).statusCode).toBe(404); // another product's slug cannot reach this release's file
    const draft = await release(ctx, p.id, { version: '1.9.0' }, { publish: false });
    const res = await download(ctx, ctx.cookies.free, p.slug, draft.fileId);
    expect(res.statusCode).toBe(404); // not even the owner: a draft does not exist for buyers
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('a withdrawn release cannot be downloaded, and the owner is told why in plain words', async () => {
    const { ctx, p, v1 } = await owned();
    await send(ctx, 'POST', `${V}/versions/${v1.id}/withdraw`, ctx.cookies.admin, { note: 'internal reason' });
    const res = await download(ctx, ctx.cookies.free, p.slug, v1.fileId);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('VERSION_UNAVAILABLE');
    expect(res.json().error.message).toMatch(/withdrawn/);
    expect(res.body).not.toMatch(/internal reason/);
    expect(await countRows(ctx, 'marketplace_downloads', 'file_id = $1', [v1.fileId])).toBe(0);
    await send(ctx, 'POST', `${V}/versions/${v1.id}/publish`, ctx.cookies.admin); // reinstated
    expect((await download(ctx, ctx.cookies.free, p.slug, v1.fileId)).statusCode).toBe(200);
  });

  it('follows the purchase: a refund ends access to every release', async () => {
    const { ctx, p, v2, buyer } = await owned();
    await ctx.app.billing.recordManualRefund(ctx.users.admin.id, buyer.paymentId, undefined, 'refund');
    const res = await download(ctx, ctx.cookies.free, p.slug, v2.fileId);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('PURCHASE_REQUIRED');
  });

  it('follows the licence: suspended or revoked pauses all downloads, reactivating restores them', async () => {
    const { ctx, p, v2 } = await owned();
    const [lic] = (await get(ctx, '/api/marketplace/licenses', ctx.cookies.free)).json().licenses as { id: string }[];
    const act = (what: string) => send(ctx, 'POST', `/api/admin/marketplace/licenses/${lic!.id}/${what}`, ctx.cookies.admin, { note: 'check' });
    const paused = async () => (await get(ctx, `/api/marketplace/products/${p.slug}/access`, ctx.cookies.free)).json().access.downloadsPaused as boolean;
    expect(await paused()).toBe(false);
    await act('suspend');
    const res = await download(ctx, ctx.cookies.free, p.slug, v2.fileId);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('LICENSE_INACTIVE');
    expect(await paused()).toBe(true);
    const own = (await get(ctx, `/api/marketplace/products/${p.slug}/access`, ctx.cookies.free)).json().access;
    expect((await download(ctx, ctx.cookies.free, p.slug, own.files[0].id)).statusCode).toBe(403); // product-level and release files alike
    await act('reactivate');
    expect((await download(ctx, ctx.cookies.free, p.slug, v2.fileId)).statusCode).toBe(200);
    await act('revoke');
    expect((await download(ctx, ctx.cookies.free, p.slug, v2.fileId)).json().error.code).toBe('LICENSE_INACTIVE');
    expect(await countRows(ctx, 'marketplace_downloads', 'user_id = $1', [ctx.users.free.id])).toBe(1); // refusals are not downloads
  });
});

describe('releases and the purchase flow', () => {
  it('a listing whose only files are in versions is not for sale until a version is published', async () => {
    const ctx = await setup();
    const p = await createProduct(ctx, { pricing: 'free', availability: 'available' });
    const v = await release(ctx, p.id, { version: '1.0.0' }, { publish: false });
    const { upload } = await import('./marketplace-helpers.js');
    await upload(ctx, p.id);
    await send(ctx, 'POST', `${V}/products/${p.id}/publish`, ctx.cookies.admin);
    const detail = async () => (await get(ctx, `/api/marketplace/products/${p.slug}`)).json().product;
    expect((await detail()).purchasable).toBe(false);
    expect((await buy(ctx, ctx.cookies.free, p.slug, {})).statusCode).toBe(409);
    await send(ctx, 'POST', `${V}/versions/${v.id}/publish`, ctx.cookies.admin);
    expect((await detail()).purchasable).toBe(true);
    expect((await buy(ctx, ctx.cookies.free, p.slug, {})).statusCode).toBe(201);
    expect((await download(ctx, ctx.cookies.free, p.slug, v.fileId)).statusCode).toBe(200);
    await send(ctx, 'POST', `${V}/versions/${v.id}/withdraw`, ctx.cookies.admin, { note: 'withdrawn' });
    expect((await detail()).purchasable).toBe(false); // nothing left to deliver
  });

  it('"what you get now" is the latest release; older releases are reached through the history', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await release(ctx, p.id, { version: '1.1.0', releaseDate: isoDay(ctx, 30) }, { file: { data: EX4_B, name: 'Old.ex4' } });
    const cur = await release(ctx, p.id, { version: '1.2.0', releaseDate: isoDay(ctx, 5) }, { file: { data: EX4, name: 'New.ex4' } });
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    const names = (xs: { name: string }[]) => xs.map((f) => f.name).sort();
    expect(names((await get(ctx, `/api/marketplace/products/${p.slug}/access`, ctx.cookies.free)).json().access.files)).toEqual(['New.ex4', 'Trend Rider.ex4']);
    expect(names((await get(ctx, '/api/marketplace/purchases', ctx.cookies.free)).json().purchases[0].files)).toEqual(['New.ex4', 'Trend Rider.ex4']);
    void cur;
  });
});
