import { describe, expect, it } from 'vitest';
import { deliver, get, row, send, setup, countRows, type Ctx } from './helpers.js';
import { createProduct, publishedProduct } from './marketplace-helpers.js';
import { buy, buyAndPay, download, forSale, settle, startBuy } from './marketplace-purchase-helpers.js';

const purchaseRow = async (ctx: Ctx, id: string) => (await row<{ status: string; entitlement_key: string | null; revoked_at: Date | null; source: string; payment_id: string | null }>(ctx, 'select * from marketplace_purchases where id = $1', [id]))[0]!;
const payRow = async (ctx: Ctx, id: string) => (await row<{ status: string; plan_id: string | null; product_id: string | null }>(ctx, 'select * from payments where id = $1', [id]))[0]!;
const canDownload = async (ctx: Ctx, cookie: string, p: { slug: string; fileId: string }) => (await download(ctx, cookie, p.slug, p.fileId)).statusCode === 200;

describe('starting a paid purchase', () => {
  it('requires a signed-in member', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    expect((await buy(ctx, undefined, p.slug)).statusCode).toBe(401);
    expect(await countRows(ctx, 'payments')).toBe(0);
    expect(await countRows(ctx, 'marketplace_purchases')).toBe(0);
  });

  it('creates a PENDING payment and purchase priced by the server, and grants nothing yet', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const res = await buy(ctx, ctx.cookies.free, p.slug);
    expect(res.statusCode).toBe(201);
    expect(res.json().payment).toMatchObject({ status: 'pending', amountMinor: 250000, currency: 'KES', provider: 'mock', kind: 'product', productSlug: p.slug });
    expect(res.json().purchase).toMatchObject({ status: 'pending', hasAccess: false, source: 'payment', product: { slug: p.slug } });
    expect(res.json().action).toMatchObject({ type: 'prompt' });
    // It is an ordinary row of the existing payments table, linked to a product and not to a plan.
    const pay = await payRow(ctx, res.json().payment.id);
    expect(pay).toMatchObject({ status: 'pending', plan_id: null, product_id: p.id });
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(false);
    expect((await get(ctx, `/api/marketplace/products/${p.slug}/access`, ctx.cookies.free)).json().access).toMatchObject({ owned: false, files: [], pendingPaymentId: res.json().payment.id });
    expect((await get(ctx, '/api/me', ctx.cookies.free)).json().user.access.premium).toBe(false); // buying a robot is not a subscription
    expect(await countRows(ctx, 'subscriptions', 'user_id = $1', [ctx.users.free.id])).toBe(0);
  });

  it.each([['priceMinor', 1], ['amountMinor', 1], ['amount', 1], ['price', 1], ['currency', 'USD'], ['status', 'completed'], ['owned', true], ['productId', 'x'], ['entitlementKey', 'x']])(
    'rejects a client-supplied %s (price/state manipulation)', async (field, value) => {
      const ctx = await setup();
      const p = await forSale(ctx);
      expect((await buy(ctx, ctx.cookies.free, p.slug, { provider: 'mock', [field]: value })).statusCode).toBe(400);
      expect(await countRows(ctx, 'payments')).toBe(0);
      expect(await countRows(ctx, 'marketplace_purchases')).toBe(0);
    });

  it('needs a payment method for a paid product, and refuses unknown providers', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    expect((await buy(ctx, ctx.cookies.free, p.slug, {})).statusCode).toBe(400);
    expect((await buy(ctx, ctx.cookies.free, p.slug, { provider: 'paypal' })).statusCode).toBe(400);
    expect(await countRows(ctx, 'marketplace_purchases')).toBe(0);
  });

  it('refuses products that are not for sale: unknown, draft, archived, coming soon, unavailable, or without a file', async () => {
    const ctx = await setup();
    const draft = await createProduct(ctx, { pricing: 'paid', priceMinor: 1000, availability: 'available' });
    const soon = await forSale(ctx, { availability: 'coming_soon' });
    const gone = await forSale(ctx, { availability: 'unavailable' });
    const archived = await forSale(ctx);
    await send(ctx, 'POST', `/api/admin/marketplace/products/${archived.id}/archive`, ctx.cookies.admin);
    const noFile = await publishedProduct(ctx, { pricing: 'paid', priceMinor: 1000, availability: 'available' });
    expect((await buy(ctx, ctx.cookies.free, 'no-such-product')).statusCode).toBe(404);
    expect((await buy(ctx, ctx.cookies.free, (draft as { slug: string }).slug)).statusCode).toBe(404);
    expect((await buy(ctx, ctx.cookies.free, archived.slug)).statusCode).toBe(404);
    for (const p of [soon, gone, noFile]) {
      const res = await buy(ctx, ctx.cookies.free, p.slug);
      expect(res.statusCode, p.slug).toBe(409);
      expect(res.json().error.code).toBe('PRODUCT_NOT_AVAILABLE');
    }
    expect(await countRows(ctx, 'payments')).toBe(0);
  });

  it('a provider failure at initiation leaves a failed purchase, no access, and a clear error', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    ctx.mock.failNextInitiate = true;
    const res = await buy(ctx, ctx.cookies.free, p.slug);
    expect(res.statusCode).toBe(502);
    const [pur] = await row<{ status: string }>(ctx, 'select status from marketplace_purchases');
    expect(pur!.status).toBe('failed');
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(false);
    expect((await buy(ctx, ctx.cookies.free, p.slug)).statusCode).toBe(201); // and the member can simply try again
  });
});

describe('a verified payment grants access', () => {
  it('payment confirmed by the provider -> purchase completed, receipt issued, download works', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const r = await buyAndPay(ctx, ctx.cookies.free, p.slug);
    expect(r.res.json()).toEqual({ received: true, outcome: 'applied' });
    expect(await payRow(ctx, r.paymentId)).toMatchObject({ status: 'succeeded' });
    expect(await purchaseRow(ctx, r.purchaseId)).toMatchObject({ status: 'completed', revoked_at: null, entitlement_key: `${ctx.users.free.id}:${p.id}` });
    expect(await countRows(ctx, 'invoices', 'payment_id = $1', [r.paymentId])).toBe(1);
    const inv = (await get(ctx, '/api/billing/invoices', ctx.cookies.free)).json().invoices[0];
    expect(inv).toMatchObject({ description: expect.stringContaining('Test Robot'), amountMinor: 250000, currency: 'KES', status: 'paid', periodStart: null, periodEnd: null });
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(true);
    expect((await get(ctx, '/api/me', ctx.cookies.free)).json().user.access.premium).toBe(false);
    const actions = (await row<{ action: string }>(ctx, 'select action from audit_log order by created_at')).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['payment.created', 'payment.succeeded', 'marketplace.purchase.completed']));
  });

  it('a browser claiming success proves nothing: only the provider-confirmed payment counts', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const s = await startBuy(ctx, ctx.cookies.free, p.slug);
    // A correctly SIGNED success webhook, but the provider's own ledger still says "pending" -> must not be believed.
    const forged = ctx.mock.signedEvent({ id: 'evt_forged_1', type: 'payment.succeeded', reference: s.reference, amountMinor: 250000, currency: 'KES' });
    expect((await deliver(ctx, forged)).json().outcome).toBe('rejected_unverified');
    expect((await purchaseRow(ctx, s.purchaseId)).status).toBe('pending');
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(false);
    // The client-facing verify endpoint asks the provider too; it also says "not yet".
    await send(ctx, 'POST', `/api/billing/payments/${s.paymentId}/verify`, ctx.cookies.free);
    expect((await purchaseRow(ctx, s.purchaseId)).status).toBe('pending');
    // Bad signature: refused outright.
    const unsigned = { raw: forged.raw, headers: { ...forged.headers, 'x-mock-signature': '00' } };
    expect((await deliver(ctx, unsigned)).statusCode).toBe(401);
  });

  it('an amount that differs from what we recorded fails the payment and grants nothing', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const s = await startBuy(ctx, ctx.cookies.free, p.slug);
    ctx.mock.ledger.get(s.reference)!.status = 'succeeded';
    const evt = ctx.mock.signedEvent({ id: 'evt_short', type: 'payment.succeeded', reference: s.reference, amountMinor: 100, currency: 'KES' });
    expect((await deliver(ctx, evt)).json().outcome).toBe('rejected_mismatch');
    expect(await payRow(ctx, s.paymentId)).toMatchObject({ status: 'failed' });
    expect((await purchaseRow(ctx, s.purchaseId)).status).toBe('failed');
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(false);
  });

  it('a member who missed the callback is recovered by the server-side verify (poll) path', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const s = await startBuy(ctx, ctx.cookies.free, p.slug);
    ctx.mock.settle(s.reference, 'succeeded'); // provider says paid; the webhook never arrives
    expect((await purchaseRow(ctx, s.purchaseId)).status).toBe('pending');
    const v = await send(ctx, 'POST', `/api/billing/payments/${s.paymentId}/verify`, ctx.cookies.free);
    expect(v.json().payment.status).toBe('succeeded');
    expect((await purchaseRow(ctx, s.purchaseId)).status).toBe('completed');
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(true);
  });

  it('only the buyer is entitled: another member with the same product gets nothing', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    expect(await canDownload(ctx, ctx.cookies.premium, p)).toBe(false);
    expect(await canDownload(ctx, ctx.cookies.moderator, p)).toBe(false);
    expect((await get(ctx, `/api/marketplace/products/${p.slug}/access`, ctx.cookies.premium)).json().access.owned).toBe(false);
  });
});

describe('failed and cancelled payments', () => {
  it('a failed payment never grants access, is recorded as failed, and the member can retry and succeed', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const s = await startBuy(ctx, ctx.cookies.free, p.slug);
    expect((await settle(ctx, s.reference, 'failed')).res.json().outcome).toBe('applied');
    expect(await payRow(ctx, s.paymentId)).toMatchObject({ status: 'failed' });
    expect((await purchaseRow(ctx, s.purchaseId)).status).toBe('failed');
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(false);
    const again = await buyAndPay(ctx, ctx.cookies.free, p.slug); // a failed purchase does not block a new attempt
    expect(again.purchaseId).not.toBe(s.purchaseId);
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(true);
    expect((await purchaseRow(ctx, s.purchaseId)).status).toBe('failed'); // history keeps the failed attempt
  });

  it('a cancelled payment is recorded as cancelled and grants nothing', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const s = await startBuy(ctx, ctx.cookies.free, p.slug);
    await settle(ctx, s.reference, 'cancelled');
    expect(await payRow(ctx, s.paymentId)).toMatchObject({ status: 'cancelled' });
    expect((await purchaseRow(ctx, s.purchaseId)).status).toBe('cancelled');
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(false);
  });

  it('a late failure can never undo a completed purchase', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const s = await startBuy(ctx, ctx.cookies.free, p.slug);
    await settle(ctx, s.reference, 'succeeded');
    const late = ctx.mock.signedEvent({ id: 'evt_late_fail', type: 'payment.failed', reference: s.reference });
    expect((await deliver(ctx, late)).json().outcome).toBe('ignored');
    expect((await purchaseRow(ctx, s.purchaseId)).status).toBe('completed');
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(true);
  });

  it('a payment that fails and is later confirmed by the provider still completes the purchase', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const s = await startBuy(ctx, ctx.cookies.free, p.slug);
    await settle(ctx, s.reference, 'failed');
    ctx.mock.ledger.get(s.reference)!.status = 'succeeded'; // provider later reports it paid
    const v = await send(ctx, 'POST', `/api/billing/payments/${s.paymentId}/verify`, ctx.cookies.free);
    expect(v.json().payment.status).toBe('succeeded');
    expect((await purchaseRow(ctx, s.purchaseId)).status).toBe('completed');
  });
});

describe('duplicate and repeated webhooks', () => {
  it('redelivering the same event creates one entitlement, one receipt and one audit entry', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const s = await startBuy(ctx, ctx.cookies.free, p.slug);
    const evt = ctx.mock.settle(s.reference, 'succeeded', 'evt_same_one');
    const outcomes = [];
    for (let i = 0; i < 4; i++) outcomes.push((await deliver(ctx, evt)).json().outcome);
    expect(outcomes).toEqual(['applied', 'duplicate', 'duplicate', 'duplicate']);
    expect(await countRows(ctx, 'marketplace_purchases', "status = 'completed'")).toBe(1);
    expect(await countRows(ctx, 'invoices', 'payment_id = $1', [s.paymentId])).toBe(1);
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.purchase.completed'")).toBe(1);
  });

  it('a DIFFERENT event id for an already-paid payment is ignored (no second grant)', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const s = await startBuy(ctx, ctx.cookies.free, p.slug);
    await deliver(ctx, ctx.mock.settle(s.reference, 'succeeded', 'evt_first'));
    expect((await deliver(ctx, ctx.mock.settle(s.reference, 'succeeded', 'evt_second'))).json().outcome).toBe('ignored');
    expect(await countRows(ctx, 'marketplace_purchases', "status = 'completed'")).toBe(1);
    expect(await countRows(ctx, 'invoices')).toBe(1);
  });

  it('simultaneous deliveries of the same event still grant once', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const s = await startBuy(ctx, ctx.cookies.free, p.slug);
    const evt = ctx.mock.settle(s.reference, 'succeeded', 'evt_race');
    const results = await Promise.all(Array.from({ length: 5 }, () => deliver(ctx, evt)));
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    expect(await countRows(ctx, 'marketplace_purchases', "status = 'completed'")).toBe(1);
    expect(await countRows(ctx, 'invoices')).toBe(1);
  });
});

describe('one purchase at a time, and no double ownership', () => {
  it('owning a product blocks buying it again', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    const res = await buy(ctx, ctx.cookies.free, p.slug);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('ALREADY_OWNED');
    expect(await countRows(ctx, 'payments')).toBe(1);
  });

  it('a payment in progress blocks a second one with a new key, but the same key is answered as a replay', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const body = { provider: 'mock', idempotencyKey: 'purchase-key-0001' };
    const a = await buy(ctx, ctx.cookies.free, p.slug, body);
    const b = await buy(ctx, ctx.cookies.free, p.slug, body);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(200);
    expect(b.json().payment.id).toBe(a.json().payment.id);
    expect(b.json().purchase.id).toBe(a.json().purchase.id);
    const c = await buy(ctx, ctx.cookies.free, p.slug, { provider: 'mock', idempotencyKey: 'purchase-key-0002' });
    expect(c.statusCode).toBe(409);
    expect(c.json().error.code).toBe('PURCHASE_PENDING');
    expect(await countRows(ctx, 'payments')).toBe(1);
    expect(await countRows(ctx, 'marketplace_purchases')).toBe(1);
  });

  it('an unfinished payment stops blocking after the pending window', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await startBuy(ctx, ctx.cookies.free, p.slug);
    ctx.clock.advanceMs(16 * 60_000);
    expect((await buy(ctx, ctx.cookies.free, p.slug)).statusCode).toBe(201);
  });

  it('an idempotency key used for a plan cannot be replayed for a product (and vice versa)', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const key = 'shared-key-00000001';
    expect((await ctx.app.inject({ method: 'POST', url: '/api/billing/checkout', headers: { cookie: ctx.cookies.free }, payload: { planCode: 'premium_monthly', provider: 'mock', idempotencyKey: key } })).statusCode).toBe(201);
    expect((await buy(ctx, ctx.cookies.free, p.slug, { provider: 'mock', idempotencyKey: key })).statusCode).toBe(409);
  });

  it('a duplicate payment (paid twice in a race) gives no second entitlement and is flagged for a refund', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const first = await startBuy(ctx, ctx.cookies.free, p.slug);
    ctx.clock.advanceMs(16 * 60_000);
    const second = await startBuy(ctx, ctx.cookies.free, p.slug); // allowed: the first looked abandoned
    await settle(ctx, first.reference);
    await settle(ctx, second.reference);
    expect(await countRows(ctx, 'marketplace_purchases', 'entitlement_key is not null')).toBe(1);
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.purchase.duplicate_payment'")).toBe(1);
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(true);
  });
});

describe('free products', () => {
  it('can be acquired with no payment: access is immediate, and nothing touches billing', async () => {
    const ctx = await setup();
    const p = await forSale(ctx, { pricing: 'free', priceMinor: undefined });
    const res = await buy(ctx, ctx.cookies.free, p.slug, {});
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ payment: null, action: null, purchase: { status: 'completed', source: 'free', amountMinor: 0, hasAccess: true } });
    expect(await countRows(ctx, 'payments')).toBe(0);
    expect(await countRows(ctx, 'invoices')).toBe(0);
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(true);
  });

  it('is idempotent: asking again returns the same acquisition, and simultaneous asks create one', async () => {
    const ctx = await setup();
    const p = await forSale(ctx, { pricing: 'free', priceMinor: undefined });
    const results = await Promise.all(Array.from({ length: 5 }, () => buy(ctx, ctx.cookies.free, p.slug, {})));
    expect(results.every((r) => r.statusCode === 200 || r.statusCode === 201)).toBe(true);
    expect(new Set(results.map((r) => r.json().purchase.id)).size).toBe(1);
    expect(await countRows(ctx, 'marketplace_purchases')).toBe(1);
    expect((await buy(ctx, ctx.cookies.free, p.slug, {})).statusCode).toBe(200);
  });

  it('requires an account, and an unavailable free product cannot be acquired', async () => {
    const ctx = await setup();
    const p = await forSale(ctx, { pricing: 'free', priceMinor: undefined });
    const soon = await forSale(ctx, { pricing: 'free', priceMinor: undefined, availability: 'coming_soon' });
    expect((await buy(ctx, undefined, p.slug, {})).statusCode).toBe(401);
    expect((await buy(ctx, ctx.cookies.free, soon.slug, {})).statusCode).toBe(409);
    expect(await countRows(ctx, 'marketplace_purchases')).toBe(0);
  });

  it('is audited', async () => {
    const ctx = await setup();
    const p = await forSale(ctx, { pricing: 'free', priceMinor: undefined });
    await buy(ctx, ctx.cookies.free, p.slug, {});
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.purchase.free_acquired' and actor_id = $1", [ctx.users.free.id])).toBe(1);
  });
});

describe('purchase history', () => {
  it('lists the member\'s own purchases newest first with their status, files only while entitled, and nobody else\'s', async () => {
    const ctx = await setup();
    const a = await forSale(ctx, { name: 'Alpha Bot' });
    const b = await forSale(ctx, { name: 'Bravo Bot' });
    const c = await forSale(ctx, { name: 'Charlie Bot' });
    await buyAndPay(ctx, ctx.cookies.free, a.slug);
    ctx.clock.advanceMs(1000);
    const failed = await startBuy(ctx, ctx.cookies.free, b.slug);
    await settle(ctx, failed.reference, 'failed');
    ctx.clock.advanceMs(1000);
    await startBuy(ctx, ctx.cookies.free, c.slug); // still pending
    await buyAndPay(ctx, ctx.cookies.premium, a.slug);

    const h = (await get(ctx, '/api/marketplace/purchases', ctx.cookies.free)).json();
    expect(h.total).toBe(3);
    expect(h.purchases.map((x: { product: { name: string } }) => x.product.name)).toEqual(['Charlie Bot', 'Bravo Bot', 'Alpha Bot']);
    expect(h.purchases.map((x: { status: string }) => x.status)).toEqual(['pending', 'failed', 'completed']);
    expect(h.purchases[2]).toMatchObject({ hasAccess: true, amountMinor: 250000, paymentStatus: 'succeeded', files: [{ id: a.fileId, name: a.fileName }], downloadCount: 0 });
    expect(h.purchases[0].files).toEqual([]); // pending: nothing to download
    expect(h.purchases[1].files).toEqual([]);
    expect(JSON.stringify(h)).not.toMatch(/storage|sha256|provider_reference|idempotency/);
    expect((await get(ctx, '/api/marketplace/purchases', ctx.cookies.moderator)).json().purchases).toEqual([]);
    expect((await get(ctx, '/api/marketplace/purchases')).statusCode).toBe(401);
    expect((await get(ctx, '/api/marketplace/purchases?limit=1&offset=1', ctx.cookies.free)).json()).toMatchObject({ total: 3, hasMore: true });
  });

  it('keeps showing what was bought after the listing changes or is archived', async () => {
    const ctx = await setup();
    const p = await forSale(ctx, { name: 'Old Name' });
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    await send(ctx, 'PATCH', `/api/admin/marketplace/products/${p.id}`, ctx.cookies.admin, { name: 'New Name', version: '9.9.9' });
    await send(ctx, 'POST', `/api/admin/marketplace/products/${p.id}/archive`, ctx.cookies.admin);
    const item = (await get(ctx, '/api/marketplace/purchases', ctx.cookies.free)).json().purchases[0];
    expect(item.product).toMatchObject({ name: 'Old Name', version: '1.0.0' });
    expect(item.files).toHaveLength(1);
  });
});

describe('refunds remove access', () => {
  it('a full refund revokes the purchase and the download; the member can buy again', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const r = await buyAndPay(ctx, ctx.cookies.free, p.slug);
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(true);
    await ctx.app.billing.recordManualRefund(ctx.users.admin.id, r.paymentId, undefined, 'customer request');
    expect(await purchaseRow(ctx, r.purchaseId)).toMatchObject({ status: 'refunded', entitlement_key: null });
    expect((await purchaseRow(ctx, r.purchaseId)).revoked_at).not.toBeNull();
    expect((await download(ctx, ctx.cookies.free, p.slug, p.fileId)).statusCode).toBe(403);
    const item = (await get(ctx, '/api/marketplace/purchases', ctx.cookies.free)).json().purchases[0];
    expect(item).toMatchObject({ status: 'refunded', hasAccess: false, revokeReason: 'refunded', files: [] });
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.purchase.revoked'")).toBe(1);
    expect((await buyAndPay(ctx, ctx.cookies.free, p.slug)).res.json().outcome).toBe('applied');
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(true);
  });

  it('a partial refund keeps access', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const r = await buyAndPay(ctx, ctx.cookies.free, p.slug);
    await ctx.app.billing.recordManualRefund(ctx.users.admin.id, r.paymentId, 50000, 'goodwill');
    expect((await purchaseRow(ctx, r.purchaseId)).status).toBe('completed');
    expect(await canDownload(ctx, ctx.cookies.free, p)).toBe(true);
  });
});

describe('subscriptions are untouched', () => {
  it('a plan checkout and a product checkout coexist; only the plan grants premium', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    expect((await get(ctx, '/api/me', ctx.cookies.free)).json().user.access.premium).toBe(false);
    const plan = await ctx.app.inject({ method: 'POST', url: '/api/billing/checkout', headers: { cookie: ctx.cookies.free }, payload: { planCode: 'premium_monthly', provider: 'mock' } });
    expect(plan.statusCode).toBe(201);
    const ref = (await row<{ provider_reference: string }>(ctx, 'select provider_reference from payments where id = $1', [plan.json().payment.id]))[0]!.provider_reference;
    await settle(ctx, ref);
    expect((await get(ctx, '/api/me', ctx.cookies.free)).json().user.access.premium).toBe(true);
    const list = (await get(ctx, '/api/billing/payments', ctx.cookies.free)).json().payments;
    expect(list.map((x: { kind: string }) => x.kind).sort()).toEqual(['plan', 'product']);
  });
});
