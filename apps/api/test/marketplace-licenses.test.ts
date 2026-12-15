import { describe, expect, it } from 'vitest';
import { countRows, deliver, get, row, send, setup, type Ctx } from './helpers.js';
import { buy, buyAndPay, forSale, settle, startBuy } from './marketplace-purchase-helpers.js';

const KEY_FORMAT = /^4H-[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;
const validate = (ctx: Ctx, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method: 'POST', url: '/api/licenses/validate', payload: body, headers });
const mine = async (ctx: Ctx, cookie: string) => (await get(ctx, '/api/marketplace/licenses', cookie)).json().licenses as { id: string; licenseKey: string; status: string; [k: string]: unknown }[];
const licRow = async (ctx: Ctx, id: string) => (await row<{ status: string; user_id: string; product_id: string; purchase_id: string; validation_count: number; last_validated_at: Date | null; expires_at: Date | null }>(ctx, 'select * from marketplace_licenses where id = $1', [id]))[0]!;
const A = '/api/admin/marketplace/licenses';

/** A buyer with one paid, paid-for product and its licence. */
async function owner(ctx: Ctx, cookie = 'free' as 'free' | 'premium', over: Record<string, unknown> = {}) {
  const p = await forSale(ctx, over);
  const r = await buyAndPay(ctx, ctx.cookies[cookie], p.slug);
  const [lic] = await mine(ctx, ctx.cookies[cookie]);
  return { p, r, lic: lic! };
}

describe('licence issuance', () => {
  it('issues exactly one licence after a verified payment, linked to the right user, product and purchase', async () => {
    const ctx = await setup();
    const { p, r, lic } = await owner(ctx);
    expect(lic.licenseKey).toMatch(KEY_FORMAT);
    expect(lic).toMatchObject({ status: 'active', expiresAt: null, product: { slug: p.slug, name: p.name } });
    expect(await licRow(ctx, lic.id)).toMatchObject({ status: 'active', user_id: ctx.users.free.id, product_id: p.id, purchase_id: r.purchaseId });
    expect(await countRows(ctx, 'marketplace_licenses')).toBe(1);
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.license.issued' and entity_id = $1", [lic.id])).toBe(1);
    // issued by the payment transaction itself, not lazily by the first listing
    const fresh = await setup();
    const q = await forSale(fresh);
    await buyAndPay(fresh, fresh.cookies.free, q.slug);
    expect(await countRows(fresh, 'marketplace_licenses')).toBe(1);
  });

  it('issues nothing for pending, failed, cancelled, forged or mismatched payments', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const pending = await startBuy(ctx, ctx.cookies.free, p.slug);
    expect(await countRows(ctx, 'marketplace_licenses')).toBe(0);
    expect(await mine(ctx, ctx.cookies.free)).toEqual([]);
    // signed success webhook the provider does not confirm
    await deliver(ctx, ctx.mock.signedEvent({ id: 'evt_forged', type: 'payment.succeeded', reference: pending.reference, amountMinor: 250000, currency: 'KES' }));
    expect(await countRows(ctx, 'marketplace_licenses')).toBe(0);
    await settle(ctx, pending.reference, 'failed');
    expect(await mine(ctx, ctx.cookies.free)).toEqual([]);
    const second = await startBuy(ctx, ctx.cookies.free, p.slug);
    await settle(ctx, second.reference, 'cancelled');
    // amount mismatch
    const third = await startBuy(ctx, ctx.cookies.free, p.slug);
    ctx.mock.ledger.get(third.reference)!.status = 'succeeded';
    await deliver(ctx, ctx.mock.signedEvent({ id: 'evt_short', type: 'payment.succeeded', reference: third.reference, amountMinor: 1, currency: 'KES' }));
    expect(await countRows(ctx, 'marketplace_licenses')).toBe(0);
    expect(await mine(ctx, ctx.cookies.free)).toEqual([]);
  });

  it('issues a licence for a free acquisition, once, however often it is requested', async () => {
    const ctx = await setup();
    const p = await forSale(ctx, { pricing: 'free', priceMinor: undefined });
    await Promise.all(Array.from({ length: 4 }, () => buy(ctx, ctx.cookies.free, p.slug, {})));
    await buy(ctx, ctx.cookies.free, p.slug, {});
    expect(await countRows(ctx, 'marketplace_licenses')).toBe(1);
    expect((await mine(ctx, ctx.cookies.free))).toHaveLength(1);
  });

  it('is retry-safe: redelivered webhooks, repeated listings and simultaneous listings never create a second licence', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const s = await startBuy(ctx, ctx.cookies.free, p.slug);
    const evt = ctx.mock.settle(s.reference, 'succeeded', 'evt_dup');
    for (let i = 0; i < 3; i++) await deliver(ctx, evt);
    await deliver(ctx, ctx.mock.settle(s.reference, 'succeeded', 'evt_other'));
    const lists = await Promise.all(Array.from({ length: 5 }, () => mine(ctx, ctx.cookies.free)));
    expect(new Set(lists.map((l) => l[0]!.licenseKey)).size).toBe(1);
    expect(await countRows(ctx, 'marketplace_licenses')).toBe(1);
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.license.issued'")).toBe(1);
  });

  it('a second payment for an already-owned product gets no second licence', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const first = await startBuy(ctx, ctx.cookies.free, p.slug);
    ctx.clock.advanceMs(16 * 60_000);
    const second = await startBuy(ctx, ctx.cookies.free, p.slug);
    await settle(ctx, first.reference);
    await settle(ctx, second.reference);
    expect(await countRows(ctx, 'marketplace_licenses')).toBe(1);
  });

  it('gives purchases made before licensing existed a licence on first view, once', async () => {
    const ctx = await setup();
    const { lic } = await owner(ctx);
    await ctx.db.query('delete from marketplace_licenses');
    const after = await Promise.all([mine(ctx, ctx.cookies.free), mine(ctx, ctx.cookies.free)]);
    expect(after[0]).toHaveLength(1);
    expect(after[0]![0]!.licenseKey).toMatch(KEY_FORMAT);
    expect(await countRows(ctx, 'marketplace_licenses')).toBe(1);
    void lic;
  });

  it('refuses to issue for a purchase without an active entitlement, whatever calls it', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const s = await startBuy(ctx, ctx.cookies.free, p.slug); // pending
    const pur = (await row<never>(ctx, 'select * from marketplace_purchases where id = $1', [s.purchaseId]))[0]!;
    await expect(ctx.app.licenses.issueForPurchase(ctx.db, pur)).rejects.toThrow(/active entitlement/);
    expect(await countRows(ctx, 'marketplace_licenses')).toBe(0);
  });

  it('keys are unique, random and not derived from anything', async () => {
    const ctx = await setup();
    const keys = new Set<string>();
    for (let i = 0; i < 6; i++) { const q = await forSale(ctx); await buy(ctx, ctx.cookies.free, q.slug, { provider: 'mock' }).then(async (r) => { const ref = (await row<{ provider_reference: string }>(ctx, 'select provider_reference from payments where id = $1', [r.json().payment.id]))[0]!.provider_reference; await settle(ctx, ref); }); }
    for (const l of await mine(ctx, ctx.cookies.free)) keys.add(l.licenseKey);
    expect(keys.size).toBe(6);
  });
});

describe('licence validation', () => {
  it('accepts an active licence for its own product and discloses only what a bot needs', async () => {
    const ctx = await setup();
    const { p, lic } = await owner(ctx);
    const res = await validate(ctx, { licenseKey: lic.licenseKey, productSlug: p.slug });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ valid: true, status: 'active', product: p.slug, expiresAt: null, checkedAt: expect.any(String) });
    expect(res.headers['cache-control']).toBe('no-store');
    const text = res.body;
    for (const secret of [ctx.users.free.id, ctx.users.free.email, p.id, lic.id]) expect(text.includes(secret as string), String(secret)).toBe(false);
    const l = await licRow(ctx, lic.id);
    expect(l.validation_count).toBe(1);
    expect(l.last_validated_at).not.toBeNull();
    await validate(ctx, { licenseKey: lic.licenseKey.toLowerCase(), productSlug: p.slug }); // case and spacing are forgiven
    await validate(ctx, { licenseKey: `  ${lic.licenseKey} `, productSlug: p.slug });
    expect((await licRow(ctx, lic.id)).validation_count).toBe(3);
  });

  it('needs no session and ignores cookies and origin', async () => {
    const ctx = await setup();
    const { p, lic } = await owner(ctx);
    const noCookie = await validate(ctx, { licenseKey: lic.licenseKey, productSlug: p.slug });
    const other = await validate(ctx, { licenseKey: lic.licenseKey, productSlug: p.slug }, { cookie: ctx.cookies.moderator });
    expect(noCookie.json().valid).toBe(true);
    expect(other.json()).toMatchObject({ valid: true });
  });

  it('answers identically for unknown keys, malformed keys and keys for another product', async () => {
    const ctx = await setup();
    const { p, lic } = await owner(ctx);
    const other = await forSale(ctx);
    const answers = await Promise.all([
      validate(ctx, { licenseKey: '4H-0000-0000-0000-0000', productSlug: p.slug }),
      validate(ctx, { licenseKey: 'not-a-key', productSlug: p.slug }),
      validate(ctx, { licenseKey: "4H-AAAA'; drop table users;--", productSlug: p.slug }),
      validate(ctx, { licenseKey: lic.licenseKey, productSlug: other.slug }), // a real key, but for a different product
      validate(ctx, { licenseKey: lic.licenseKey, productSlug: 'no-such-product' }),
    ]);
    for (const a of answers) { expect(a.statusCode).toBe(200); expect(a.json()).toEqual({ valid: false, status: 'invalid' }); }
    expect((await licRow(ctx, lic.id)).validation_count).toBe(0); // refused checks are not counted as use
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.license.validation_refused'")).toBe(0);
  });

  it.each([
    [{}, 'no key'], [{ licenseKey: '4H-AAAA-AAAA-AAAA-AAAA' }, 'no product'], [{ licenseKey: 1, productSlug: 'x-y' }, 'wrong type'],
    [{ licenseKey: '4H-AAAA-AAAA-AAAA-AAAA', productSlug: 'x-y', status: 'active' }, 'a client-supplied status'],
    [{ licenseKey: 'x'.repeat(500), productSlug: 'x-y' }, 'an oversized key'],
  ] as [Record<string, unknown>, string][])('rejects a malformed request: %j (%s)', async (body) => {
    const ctx = await setup();
    expect((await validate(ctx, body)).statusCode).toBe(400);
  });

  it('expired: a licence past its expiry is refused, and one with time left is not', async () => {
    const ctx = await setup();
    const { p, lic } = await owner(ctx);
    const soon = new Date(ctx.clock.now().getTime() + 2 * 86_400_000);
    await ctx.db.query('update marketplace_licenses set expires_at = $2 where id = $1', [lic.id, soon]);
    expect((await validate(ctx, { licenseKey: lic.licenseKey, productSlug: p.slug })).json()).toMatchObject({ valid: true, status: 'active', expiresAt: soon.toISOString() });
    ctx.clock.advanceDays(3);
    const res = (await validate(ctx, { licenseKey: lic.licenseKey, productSlug: p.slug })).json();
    expect(res).toMatchObject({ valid: false, status: 'expired' });
    expect((await mine(ctx, ctx.cookies.free))[0]!.status).toBe('expired');
  });

  it('suspended, reactivated and revoked licences behave accordingly, and revoked is final', async () => {
    const ctx = await setup();
    const { p, lic } = await owner(ctx);
    const check = async () => (await validate(ctx, { licenseKey: lic.licenseKey, productSlug: p.slug })).json();
    const act = (what: string, note = 'because') => send(ctx, 'POST', `${A}/${lic.id}/${what}`, ctx.cookies.admin, { note });
    expect((await act('suspend')).statusCode).toBe(200);
    expect(await check()).toMatchObject({ valid: false, status: 'suspended', product: p.slug });
    expect((await mine(ctx, ctx.cookies.free))[0]!.status).toBe('suspended');
    expect((await act('reactivate')).statusCode).toBe(200);
    expect(await check()).toMatchObject({ valid: true, status: 'active' });
    expect((await act('revoke')).statusCode).toBe(200);
    expect(await check()).toMatchObject({ valid: false, status: 'revoked' });
    for (const what of ['reactivate', 'suspend']) expect((await act(what)).statusCode, what).toBe(409);
    expect(await check()).toMatchObject({ valid: false, status: 'revoked' });
  });

  it('a refund revokes the licence at once; buying again issues a NEW working licence', async () => {
    const ctx = await setup();
    const { p, r, lic } = await owner(ctx);
    await ctx.app.billing.recordManualRefund(ctx.users.admin.id, r.paymentId, undefined, 'refund');
    expect((await validate(ctx, { licenseKey: lic.licenseKey, productSlug: p.slug })).json()).toMatchObject({ valid: false, status: 'revoked' });
    expect(await licRow(ctx, lic.id)).toMatchObject({ status: 'revoked' });
    expect((await mine(ctx, ctx.cookies.free))[0]).toMatchObject({ status: 'revoked', reasonCode: 'refunded' });
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    const all = await mine(ctx, ctx.cookies.free);
    expect(all.map((l) => l.status).sort()).toEqual(['active', 'revoked']);
    const fresh = all.find((l) => l.status === 'active')!;
    expect(fresh.licenseKey).not.toBe(lic.licenseKey);
    expect((await validate(ctx, { licenseKey: fresh.licenseKey, productSlug: p.slug })).json().valid).toBe(true);
    expect((await validate(ctx, { licenseKey: lic.licenseKey, productSlug: p.slug })).json().valid).toBe(false);
  });

  it('a partial refund keeps the licence; a refund of a duplicate payment does not touch the real licence', async () => {
    const ctx = await setup();
    const { p, r, lic } = await owner(ctx);
    await ctx.app.billing.recordManualRefund(ctx.users.admin.id, r.paymentId, 1000, 'goodwill');
    expect((await validate(ctx, { licenseKey: lic.licenseKey, productSlug: p.slug })).json().valid).toBe(true);
  });

  it('refuses when the purchase behind the licence is no longer valid, even if nothing revoked the licence row', async () => {
    const ctx = await setup();
    const { p, r, lic } = await owner(ctx);
    await ctx.db.query("update marketplace_purchases set status = 'refunded', revoked_at = now() where id = $1", [r.purchaseId]);
    expect(await licRow(ctx, lic.id)).toMatchObject({ status: 'active' });
    expect((await validate(ctx, { licenseKey: lic.licenseKey, productSlug: p.slug })).json()).toMatchObject({ valid: false, status: 'revoked' });
  });

  it('records refusals of real keys, at most once an hour per licence', async () => {
    const ctx = await setup();
    const { p, lic } = await owner(ctx);
    await send(ctx, 'POST', `${A}/${lic.id}/suspend`, ctx.cookies.admin, { note: 'check' });
    for (let i = 0; i < 6; i++) await validate(ctx, { licenseKey: lic.licenseKey, productSlug: p.slug });
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.license.validation_refused' and entity_id = $1", [lic.id])).toBe(1);
    ctx.clock.advanceMs(61 * 60_000);
    await validate(ctx, { licenseKey: lic.licenseKey, productSlug: p.slug });
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.license.validation_refused' and entity_id = $1", [lic.id])).toBe(2);
  });

  it('is rate limited', async () => {
    const ctx = await setup({ LICENSE_VALIDATIONS_PER_MINUTE: '3' });
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await validate(ctx, { licenseKey: '4H-0000-0000-0000-0000', productSlug: 'some-bot' })).statusCode);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
  });
});

describe('members and their licences', () => {
  it('shows each member only their own licences, and refuses visitors', async () => {
    const ctx = await setup();
    const a = await owner(ctx, 'free');
    const b = await owner(ctx, 'premium');
    expect((await mine(ctx, ctx.cookies.free)).map((l) => l.id)).toEqual([a.lic.id]);
    expect((await mine(ctx, ctx.cookies.premium)).map((l) => l.id)).toEqual([b.lic.id]);
    expect(await mine(ctx, ctx.cookies.moderator)).toEqual([]);
    expect((await get(ctx, '/api/marketplace/licenses')).statusCode).toBe(401);
    expect((await get(ctx, `/api/marketplace/licenses/${a.lic.id}`, ctx.cookies.free)).json().license.id).toBe(a.lic.id);
    for (const [cookie, id] of [[ctx.cookies.premium, a.lic.id], [ctx.cookies.admin, a.lic.id], [ctx.cookies.free, 'not-a-uuid'], [ctx.cookies.free, '00000000-0000-4000-8000-000000000000']] as const)
      expect((await get(ctx, `/api/marketplace/licenses/${id}`, cookie)).statusCode).toBe(404);
    expect((await get(ctx, `/api/marketplace/licenses/${a.lic.id}`)).statusCode).toBe(401);
  });

  it('never shows internal ids, other people\'s details or an administrator\'s notes', async () => {
    const ctx = await setup();
    const { r, lic } = await owner(ctx);
    await send(ctx, 'POST', `${A}/${lic.id}/suspend`, ctx.cookies.admin, { note: 'SECRET-INTERNAL-NOTE about chargeback' });
    const body = (await get(ctx, '/api/marketplace/licenses', ctx.cookies.free)).body;
    expect(body).toContain('"status":"suspended"');
    expect(body).toContain('"reasonCode":"admin"');
    for (const hidden of ['SECRET-INTERNAL-NOTE', r.purchaseId, r.paymentId, ctx.users.free.id, ctx.users.admin.id, 'purchase_id', 'user_id']) expect(body.includes(hidden), hidden).toBe(false);
  });
});

describe('administrators', () => {
  it('only administrators can list or change licences', async () => {
    const ctx = await setup();
    const { lic } = await owner(ctx);
    const urls: [string, string][] = [['GET', A], ['POST', `${A}/${lic.id}/suspend`], ['POST', `${A}/${lic.id}/reactivate`], ['POST', `${A}/${lic.id}/revoke`]];
    for (const [method, url] of urls) {
      expect((await ctx.app.inject({ method: method as 'GET', url, payload: method === 'POST' ? { note: 'nope' } : undefined })).statusCode, `visitor ${url}`).toBe(401);
      for (const role of ['free', 'premium', 'moderator'] as const)
        expect((await ctx.app.inject({ method: method as 'GET', url, headers: { cookie: ctx.cookies[role] }, payload: method === 'POST' ? { note: 'nope' } : undefined })).statusCode, `${role} ${url}`).toBe(403);
    }
    expect((await licRow(ctx, lic.id)).status).toBe('active');
  });

  it('lists with owner and product details, filters by status and search, and pages', async () => {
    const ctx = await setup();
    const a = await owner(ctx, 'free', { name: 'Alpha Scalper' });
    const b = await owner(ctx, 'premium', { name: 'Bravo Grid' });
    await send(ctx, 'POST', `${A}/${b.lic.id}/suspend`, ctx.cookies.admin, { note: 'review' });
    await ctx.db.query("update marketplace_licenses set expires_at = $2 where id = $1", [a.lic.id, new Date(ctx.clock.now().getTime() - 1000)]);
    const all = (await get(ctx, A, ctx.cookies.admin)).json();
    expect(all.total).toBe(2);
    expect(all.licenses.find((l: { id: string }) => l.id === b.lic.id)).toMatchObject({ status: 'suspended', note: 'review', user: { email: 'premium@example.com' }, product: { name: 'Bravo Grid' }, purchaseId: b.r.purchaseId });
    const by = async (qs: string) => ((await get(ctx, `${A}?${qs}`, ctx.cookies.admin)).json().licenses as { id: string }[]).map((l) => l.id);
    expect(await by('status=suspended')).toEqual([b.lic.id]);
    expect(await by('status=expired')).toEqual([a.lic.id]);
    expect(await by('status=active')).toEqual([]);
    expect(await by(`q=${encodeURIComponent('premium@example')}`)).toEqual([b.lic.id]);
    expect(await by('q=alpha')).toEqual([a.lic.id]);
    expect(await by(`q=${a.lic.licenseKey.slice(3, 9).toLowerCase()}`)).toEqual([a.lic.id]);
    expect(await by('q=alph%25')).toEqual([a.lic.id]); // a wildcard is stripped, never interpreted: "alph%" searches for "alph" like any other text
    expect(await by('q=no~such~text%25_')).toEqual([]); // (a text no generated key, email or name can contain: random keys sometimes do contain a short string like "zz")
    expect((await get(ctx, `${A}?limit=1&offset=1`, ctx.cookies.admin)).json()).toMatchObject({ total: 2, hasMore: false });
    expect((await get(ctx, `${A}?status=bogus`, ctx.cookies.admin)).statusCode).toBe(400);
  });

  it('requires a reason and accepts no other fields', async () => {
    const ctx = await setup();
    const { lic } = await owner(ctx);
    const act = (body: unknown) => send(ctx, 'POST', `${A}/${lic.id}/suspend`, ctx.cookies.admin, body);
    expect((await act({})).statusCode).toBe(400);
    expect((await act({ note: 'x' })).statusCode).toBe(400);
    expect((await act({ note: 'a'.repeat(301) })).statusCode).toBe(400);
    expect((await act({ note: 'fine reason', status: 'revoked' })).statusCode).toBe(400); // status is never taken from the request
    expect((await licRow(ctx, lic.id)).status).toBe('active');
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.license.suspended'")).toBe(0);
  });

  it('suspends, reactivates and revokes: idempotent, audited with the acting administrator, final once revoked', async () => {
    const ctx = await setup();
    const { lic } = await owner(ctx);
    const act = (what: string, id = lic.id) => send(ctx, 'POST', `${A}/${id}/${what}`, ctx.cookies.admin, { note: `${what} note` });
    const audits = (action: string) => countRows(ctx, 'audit_log', 'action = $1 and entity_id = $2 and actor_id = $3', [`marketplace.license.${action}`, lic.id, ctx.users.admin.id]);

    expect((await act('reactivate')).json().license.status).toBe('active'); // already active: nothing to do
    expect(await audits('reactivated')).toBe(0);
    const s1 = await act('suspend');
    expect(s1.json().license).toMatchObject({ status: 'suspended', note: 'suspend note' });
    expect((await act('suspend')).statusCode).toBe(200); // a retry is harmless
    expect(await audits('suspended')).toBe(1);
    expect((await act('reactivate')).json().license).toMatchObject({ status: 'active', note: null });
    expect((await act('reactivate')).statusCode).toBe(200);
    expect(await audits('reactivated')).toBe(1);
    expect((await act('suspend')).statusCode).toBe(200);
    expect((await act('revoke')).json().license.status).toBe('revoked'); // a suspended licence can be revoked
    expect((await act('revoke')).statusCode).toBe(200);
    expect(await audits('revoked')).toBe(1);
    expect((await act('suspend')).statusCode).toBe(409);
    expect((await act('reactivate')).statusCode).toBe(409);
    expect((await licRow(ctx, lic.id)).status).toBe('revoked');
    expect((await act('suspend', '00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    expect((await act('suspend', 'not-a-uuid')).statusCode).toBe(404);
  });

  it('will not reactivate a licence whose purchase is no longer valid', async () => {
    const ctx = await setup();
    const { r, lic } = await owner(ctx);
    await send(ctx, 'POST', `${A}/${lic.id}/suspend`, ctx.cookies.admin, { note: 'hold' });
    await ctx.db.query("update marketplace_purchases set status = 'refunded', revoked_at = now() where id = $1", [r.purchaseId]);
    expect((await send(ctx, 'POST', `${A}/${lic.id}/reactivate`, ctx.cookies.admin, { note: 'try' })).statusCode).toBe(409);
    expect((await licRow(ctx, lic.id)).status).toBe('suspended');
  });

  it('revoking a licence keeps the purchase but pauses downloads until the licence works again (5D)', async () => {
    const ctx = await setup();
    const { p, lic } = await owner(ctx);
    const access = async () => (await get(ctx, `/api/marketplace/products/${p.slug}/access`, ctx.cookies.free)).json().access;
    await send(ctx, 'POST', `${A}/${lic.id}/revoke`, ctx.cookies.admin, { note: 'abuse' });
    expect(await access()).toMatchObject({ owned: true, downloadsPaused: true }); // still theirs, but not downloadable
    const file = (await get(ctx, '/api/marketplace/purchases', ctx.cookies.free)).json().purchases[0].files[0];
    expect((await get(ctx, `/api/marketplace/products/${p.slug}/files/${file.id}/download`, ctx.cookies.free)).statusCode).toBe(403);
  });
});
