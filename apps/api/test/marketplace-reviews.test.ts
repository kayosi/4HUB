import { describe, expect, it } from 'vitest';
import { countRows, get, row, send, setup, type Ctx } from './helpers.js';
import { createProduct } from './marketplace-helpers.js';
import { buy, buyAndPay, forSale, startBuy, settle } from './marketplace-purchase-helpers.js';

type Role = 'free' | 'premium' | 'moderator' | 'admin';
const R = (slug: string) => `/api/marketplace/products/${slug}/reviews`;
const GOOD = { rating: 5, title: 'Solid EA', body: 'Ran it for a month on EURUSD and it behaved as described.' };
const post = (ctx: Ctx, cookie: string | undefined, slug: string, body: unknown = GOOD) => ctx.app.inject({ method: 'POST', url: R(slug), headers: cookie ? { cookie } : {}, payload: body as object });
const put = (ctx: Ctx, cookie: string | undefined, slug: string, body: unknown = GOOD) => ctx.app.inject({ method: 'PUT', url: `${R(slug)}/mine`, headers: cookie ? { cookie } : {}, payload: body as object });
const list = (ctx: Ctx, slug: string, qs = '', cookie?: string) => get(ctx, `${R(slug)}${qs ? `?${qs}` : ''}`, cookie);
const S = '/api/staff/marketplace/reviews';

/** A free product, owned by the given roles. */
async function freeProductOwnedBy(ctx: Ctx, roles: Role[]) {
  const p = await forSale(ctx, { pricing: 'free', priceMinor: undefined });
  for (const r of roles) expect((await buy(ctx, ctx.cookies[r], p.slug, {})).statusCode).toBe(201);
  return p;
}
const ratings = async (ctx: Ctx, slug: string) => (await list(ctx, slug)).json().summary as { count: number; average: number | null; distribution: Record<string, number> };

describe('reading reviews', () => {
  it('is public, starts empty without inventing anything, and only exists for listed products', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const r = await list(ctx, p.slug);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ summary: { count: 0, average: null, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } }, reviews: [], total: 0, hasMore: false, viewer: null });
    const draft = await createProduct(ctx);
    expect((await list(ctx, draft.slug)).statusCode).toBe(404);
    expect((await list(ctx, 'no-such-product')).statusCode).toBe(404);
    expect((await post(ctx, ctx.cookies.free, draft.slug)).statusCode).toBe(404);
  });
});

describe('who may review', () => {
  it('needs a signed-in member with a verified purchase', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    expect((await post(ctx, undefined, p.slug)).statusCode).toBe(401);
    expect((await put(ctx, undefined, p.slug)).statusCode).toBe(401);
    const stranger = await post(ctx, ctx.cookies.free, p.slug);
    expect(stranger.statusCode).toBe(403);
    expect(stranger.json().error.code).toBe('PURCHASE_REQUIRED');
    // a pending, failed or cancelled payment is not a purchase
    const pending = await startBuy(ctx, ctx.cookies.free, p.slug);
    expect((await post(ctx, ctx.cookies.free, p.slug)).statusCode).toBe(403);
    await settle(ctx, pending.reference, 'failed');
    expect((await post(ctx, ctx.cookies.free, p.slug)).statusCode).toBe(403);
    expect(await countRows(ctx, 'marketplace_reviews')).toBe(0);
    expect((await list(ctx, p.slug, '', ctx.cookies.free)).json().viewer).toMatchObject({ entitled: false, canReview: false, review: null });
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    expect((await list(ctx, p.slug, '', ctx.cookies.free)).json().viewer).toMatchObject({ entitled: true, canReview: true, canEdit: false });
    expect((await post(ctx, ctx.cookies.free, p.slug)).statusCode).toBe(201);
  });

  it('a free acquisition counts as ownership; staff roles get no special right to review', async () => {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['premium']);
    expect((await post(ctx, ctx.cookies.premium, p.slug)).statusCode).toBe(201);
    expect((await post(ctx, ctx.cookies.admin, p.slug)).statusCode).toBe(403);
    expect((await post(ctx, ctx.cookies.moderator, p.slug)).statusCode).toBe(403);
  });

  it('a refunded purchase can no longer review', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const r = await buyAndPay(ctx, ctx.cookies.free, p.slug);
    await ctx.app.billing.recordManualRefund(ctx.users.admin.id, r.paymentId, undefined, 'refund');
    expect((await post(ctx, ctx.cookies.free, p.slug)).statusCode).toBe(403);
  });

  it('identity, product and purchase come from the server, never the request', async () => {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['free']);
    for (const extra of [{ userId: ctx.users.admin.id }, { productId: 'x' }, { purchaseId: 'x' }, { status: 'hidden' }, { authorName: 'Someone Else' }, { verifiedPurchase: true }, { createdAt: '2020-01-01' }])
      expect((await post(ctx, ctx.cookies.free, p.slug, { ...GOOD, ...extra })).statusCode, JSON.stringify(extra)).toBe(400);
    expect(await countRows(ctx, 'marketplace_reviews')).toBe(0);
    await post(ctx, ctx.cookies.free, p.slug);
    const [saved] = await row<{ user_id: string; product_id: string; purchase_id: string; status: string }>(ctx, 'select * from marketplace_reviews');
    const [pur] = await row<{ id: string }>(ctx, 'select id from marketplace_purchases where user_id = $1 and product_id = $2', [ctx.users.free.id, p.id]);
    expect(saved).toMatchObject({ user_id: ctx.users.free.id, product_id: p.id, purchase_id: pur!.id, status: 'published' });
  });
});

describe('one review per member per product', () => {
  it('rejects a second review, including simultaneous submissions', async () => {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['free', 'premium']);
    expect((await post(ctx, ctx.cookies.free, p.slug)).statusCode).toBe(201);
    const again = await post(ctx, ctx.cookies.free, p.slug, { ...GOOD, rating: 1 });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('REVIEW_EXISTS');
    const burst = await Promise.all(Array.from({ length: 5 }, () => post(ctx, ctx.cookies.premium, p.slug)));
    expect(burst.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(burst.filter((r) => r.statusCode === 409)).toHaveLength(4);
    expect(await countRows(ctx, 'marketplace_reviews', 'user_id = $1', [ctx.users.premium.id])).toBe(1);
    expect((await ratings(ctx, p.slug)).count).toBe(2);
  });
});

describe('validation and safe text', () => {
  it.each([
    [{ ...GOOD, rating: 0 }, 'rating 0'], [{ ...GOOD, rating: 6 }, 'rating 6'], [{ ...GOOD, rating: 4.5 }, 'a fractional rating'], [{ ...GOOD, rating: '5' }, 'a text rating'],
    [{ title: 'x', body: 'A long enough body here.' }, 'no rating'], [{ rating: 5, title: 'x' }, 'no body'], [{ ...GOOD, body: 'too short' }, 'a body under 10 characters'],
    [{ ...GOOD, body: 'x'.repeat(2001) }, 'a body over 2000 characters'], [{ ...GOOD, title: 'x'.repeat(101) }, 'a title over 100 characters'],
    [{ ...GOOD, body: 'bad\u0000 control chars in here' }, 'control characters'], [{ ...GOOD, body: '          ' }, 'a blank body'],
  ] as [unknown, string][])('rejects %j (%s)', async (body) => {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['free']);
    expect((await post(ctx, ctx.cookies.free, p.slug, body)).statusCode).toBe(400);
    expect(await countRows(ctx, 'marketplace_reviews')).toBe(0);
  });

  it('keeps markup as inert text: stored and returned verbatim as JSON, never interpreted', async () => {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['free']);
    const evil = '<script>alert(1)</script><img src=x onerror=alert(2)> and [a](javascript:alert(3))';
    expect((await post(ctx, ctx.cookies.free, p.slug, { rating: 4, title: '<b>Bold</b> & "quoted"', body: evil })).statusCode).toBe(201);
    const res = await list(ctx, p.slug);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.json().reviews[0]).toMatchObject({ title: '<b>Bold</b> & "quoted"', body: evil });
    const [saved] = await row<{ body: string }>(ctx, 'select body from marketplace_reviews');
    expect(saved!.body).toBe(evil);
  });

  it('trims whitespace, and shows a display name only: no email, user id or purchase details', async () => {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['free']);
    await post(ctx, ctx.cookies.free, p.slug, { rating: 3, title: '  Fine  ', body: '   Works as advertised, nothing more.   ' });
    const body = (await list(ctx, p.slug)).body;
    const r = JSON.parse(body).reviews[0];
    expect(r).toMatchObject({ title: 'Fine', body: 'Works as advertised, nothing more.', verifiedPurchase: true });
    const [u] = await row<{ display_name: string }>(ctx, 'select display_name from users where id = $1', [ctx.users.free.id]);
    expect(r.authorName).toBe(u!.display_name);
    for (const hidden of [ctx.users.free.email, ctx.users.free.id, 'purchase_id', 'user_id', 'moderation']) expect(body.includes(hidden as string), String(hidden)).toBe(false);
  });
});

describe('editing a review', () => {
  it('lets the author change their own review, marks it edited and recalculates the rating', async () => {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['free', 'premium']);
    await post(ctx, ctx.cookies.free, p.slug, { ...GOOD, rating: 5 });
    await post(ctx, ctx.cookies.premium, p.slug, { ...GOOD, rating: 1 });
    expect((await ratings(ctx, p.slug)).average).toBe(3);
    ctx.clock.advanceMs(60_000);
    const res = await put(ctx, ctx.cookies.free, p.slug, { rating: 2, title: 'Changed my mind', body: 'It stopped working after the broker update.' });
    expect(res.statusCode).toBe(200);
    expect(res.json().review).toMatchObject({ rating: 2, title: 'Changed my mind', status: 'published', counted: true, editedAt: expect.any(String) });
    expect((await ratings(ctx, p.slug))).toMatchObject({ count: 2, average: 1.5 });
    const other = (await list(ctx, p.slug)).json().reviews.find((r: { rating: number }) => r.rating === 1);
    expect(other.editedAt).toBeNull(); // someone else's review is untouched
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.review.edited' and actor_id = $1", [ctx.users.free.id])).toBe(1);
  });

  it('cannot edit what does not exist, someone else\'s review, or an invalid edit', async () => {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['free', 'premium']);
    const none = await put(ctx, ctx.cookies.free, p.slug);
    expect(none.statusCode).toBe(404);
    expect(none.json().error.code).toBe('REVIEW_NOT_FOUND');
    await post(ctx, ctx.cookies.free, p.slug);
    // The URL names no review, only "mine": the session decides whose it is.
    expect((await put(ctx, ctx.cookies.premium, p.slug, { ...GOOD, rating: 1 })).statusCode).toBe(404);
    expect((await ratings(ctx, p.slug)).average).toBe(5);
    expect((await put(ctx, ctx.cookies.free, p.slug, { ...GOOD, rating: 9 })).statusCode).toBe(400);
    expect((await put(ctx, ctx.cookies.free, p.slug, { ...GOOD, userId: ctx.users.admin.id })).statusCode).toBe(400);
  });

  it('a review moderators have taken down cannot be edited back into view', async () => {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['free']);
    const id = (await post(ctx, ctx.cookies.free, p.slug)).json().review.id as string;
    await send(ctx, 'POST', `${S}/${id}/hide`, ctx.cookies.moderator, { note: 'spam links' });
    const res = await put(ctx, ctx.cookies.free, p.slug, { ...GOOD, body: 'A perfectly polite replacement text.' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('REVIEW_LOCKED');
    expect((await ratings(ctx, p.slug)).count).toBe(0);
  });
});

describe('ratings are calculated from what counts', () => {
  it('computes count, average (one decimal) and distribution exactly', async () => {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['free', 'premium', 'moderator', 'admin']);
    const give = (role: Role, rating: number) => post(ctx, ctx.cookies[role], p.slug, { ...GOOD, rating });
    await give('free', 5); await give('premium', 4); await give('moderator', 4);
    expect(await ratings(ctx, p.slug)).toEqual({ count: 3, average: 4.3, distribution: { 1: 0, 2: 0, 3: 0, 4: 2, 5: 1 } }); // 13 / 3 = 4.33
    await give('admin', 1);
    expect(await ratings(ctx, p.slug)).toEqual({ count: 4, average: 3.5, distribution: { 1: 1, 2: 0, 3: 0, 4: 2, 5: 1 } });
  });

  it('hidden and removed reviews drop out of the list and the average, and return when restored', async () => {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['free', 'premium', 'moderator']);
    const ids: Record<string, string> = {};
    for (const [role, rating] of [['free', 5], ['premium', 1], ['moderator', 3]] as [Role, number][]) ids[role] = (await post(ctx, ctx.cookies[role], p.slug, { ...GOOD, rating })).json().review.id;
    expect((await ratings(ctx, p.slug)).average).toBe(3);
    await send(ctx, 'POST', `${S}/${ids.premium}/hide`, ctx.cookies.moderator, { note: 'abusive' });
    expect(await ratings(ctx, p.slug)).toMatchObject({ count: 2, average: 4 });
    await send(ctx, 'POST', `${S}/${ids.free}/remove`, ctx.cookies.admin, { note: 'fake' });
    expect(await ratings(ctx, p.slug)).toMatchObject({ count: 1, average: 3 });
    expect((await list(ctx, p.slug)).json().total).toBe(1);
    await send(ctx, 'POST', `${S}/${ids.premium}/restore`, ctx.cookies.admin, { note: 'ok after review' });
    expect(await ratings(ctx, p.slug)).toMatchObject({ count: 2, average: 2 });
  });

  it('a refund removes that buyer\'s review from the numbers; buying again and editing brings it back', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    const a = await buyAndPay(ctx, ctx.cookies.free, p.slug);
    await buyAndPay(ctx, ctx.cookies.premium, p.slug);
    await post(ctx, ctx.cookies.free, p.slug, { ...GOOD, rating: 5 });
    await post(ctx, ctx.cookies.premium, p.slug, { ...GOOD, rating: 3 });
    expect((await ratings(ctx, p.slug)).average).toBe(4);
    await ctx.app.billing.recordManualRefund(ctx.users.admin.id, a.paymentId, undefined, 'refund');
    expect(await ratings(ctx, p.slug)).toMatchObject({ count: 1, average: 3 });
    const mine = (await list(ctx, p.slug, '', ctx.cookies.free)).json().viewer;
    expect(mine).toMatchObject({ entitled: false, review: { status: 'published', counted: false } });
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    expect((await put(ctx, ctx.cookies.free, p.slug, { ...GOOD, rating: 4 })).json().review.counted).toBe(true);
    expect(await ratings(ctx, p.slug)).toMatchObject({ count: 2, average: 3.5 });
  });
});

describe('sorting and pagination', () => {
  async function five() {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['free', 'premium', 'moderator', 'admin']);
    // a fifth reviewer: a second paid-up member is not needed, four reviewers plus an edit of order is enough for sorting
    const order: [Role, number][] = [['free', 3], ['premium', 5], ['moderator', 1], ['admin', 4]];
    for (const [role, rating] of order) { await post(ctx, ctx.cookies[role], p.slug, { ...GOOD, rating, title: `${role} ${rating}` }); ctx.clock.advanceMs(60_000); }
    return { ctx, p };
  }
  const titles = async (ctx: Ctx, slug: string, qs: string) => ((await list(ctx, slug, qs)).json().reviews as { title: string }[]).map((r) => r.title);

  it('sorts newest first by default, and by oldest, highest and lowest rating', async () => {
    const { ctx, p } = await five();
    expect(await titles(ctx, p.slug, '')).toEqual(['admin 4', 'moderator 1', 'premium 5', 'free 3']);
    expect(await titles(ctx, p.slug, 'sort=newest')).toEqual(['admin 4', 'moderator 1', 'premium 5', 'free 3']);
    expect(await titles(ctx, p.slug, 'sort=oldest')).toEqual(['free 3', 'premium 5', 'moderator 1', 'admin 4']);
    expect(await titles(ctx, p.slug, 'sort=highest')).toEqual(['premium 5', 'admin 4', 'free 3', 'moderator 1']);
    expect(await titles(ctx, p.slug, 'sort=lowest')).toEqual(['moderator 1', 'free 3', 'admin 4', 'premium 5']);
  });

  it('pages without gaps or repeats, and reports totals', async () => {
    const { ctx, p } = await five();
    const page1 = (await list(ctx, p.slug, 'sort=oldest&limit=3&offset=0')).json();
    const page2 = (await list(ctx, p.slug, 'sort=oldest&limit=3&offset=3')).json();
    expect(page1).toMatchObject({ total: 4, limit: 3, offset: 0, hasMore: true, sort: 'oldest' });
    expect(page2).toMatchObject({ total: 4, offset: 3, hasMore: false });
    expect([...page1.reviews, ...page2.reviews].map((r: { title: string }) => r.title)).toEqual(['free 3', 'premium 5', 'moderator 1', 'admin 4']);
    expect(page1.summary).toEqual(page2.summary); // the average covers every review, not just the page
    expect((await list(ctx, p.slug, 'limit=1&offset=99')).json()).toMatchObject({ reviews: [], hasMore: false });
  });

  it.each(['sort=best', 'limit=0', 'limit=51', 'limit=abc', 'offset=-1'])('rejects %s', async (qs) => {
    const ctx = await setup();
    const p = await forSale(ctx);
    expect((await list(ctx, p.slug, qs)).statusCode).toBe(400);
  });
});

describe('moderation', () => {
  async function reviewed() {
    const ctx = await setup();
    const p = await freeProductOwnedBy(ctx, ['free', 'premium']);
    const id = (await post(ctx, ctx.cookies.free, p.slug, { ...GOOD, rating: 2 })).json().review.id as string;
    return { ctx, p, id };
  }

  it('only moderators and administrators', async () => {
    const { ctx, id } = await reviewed();
    for (const [method, url, body] of [['GET', S], ['POST', `${S}/${id}/hide`, { note: 'nope' }], ['POST', `${S}/${id}/remove`, { note: 'nope' }], ['POST', `${S}/${id}/restore`, { note: 'nope' }]] as [string, string, unknown][]) {
      expect((await ctx.app.inject({ method: method as 'GET', url, payload: body as object | undefined })).statusCode, `visitor ${url}`).toBe(401);
      for (const role of ['free', 'premium'] as const) expect((await ctx.app.inject({ method: method as 'GET', url, headers: { cookie: ctx.cookies[role] }, payload: body as object | undefined })).statusCode, `${role} ${url}`).toBe(403);
    }
    expect((await ctx.app.inject({ method: 'GET', url: S, headers: { cookie: ctx.cookies.moderator } })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: S, headers: { cookie: ctx.cookies.admin } })).statusCode).toBe(200);
    expect((await row<{ status: string }>(ctx, 'select status from marketplace_reviews'))[0]!.status).toBe('published');
  });

  it('hides, removes and restores with a recorded reason, idempotently, and audits who did it', async () => {
    const { ctx, p, id } = await reviewed();
    const act = (what: string, cookie = ctx.cookies.moderator, body: unknown = { note: `${what} because` }) => send(ctx, 'POST', `${S}/${id}/${what}`, cookie, body);
    expect((await act('hide', ctx.cookies.moderator, {})).statusCode).toBe(400);
    expect((await act('hide', ctx.cookies.moderator, { note: 'ok', status: 'x' })).statusCode).toBe(400);
    expect((await act('restore')).json().review.status).toBe('published'); // nothing to restore: harmless
    expect((await act('hide')).json().review).toMatchObject({ status: 'hidden', note: 'hide because' });
    expect((await act('hide')).statusCode).toBe(200);
    expect(await countRows(ctx, 'audit_log', "action = 'marketplace.review.hidden' and entity_id = $1 and actor_id = $2", [id, ctx.users.moderator.id])).toBe(1);
    expect((await act('remove', ctx.cookies.admin)).json().review.status).toBe('removed');
    expect((await act('hide')).statusCode).toBe(409); // removed cannot become merely hidden
    expect((await act('restore', ctx.cookies.admin)).json().review.status).toBe('published');
    expect(await countRows(ctx, 'audit_log', "action in ('marketplace.review.removed','marketplace.review.restored') and entity_id = $1", [id])).toBe(2);
    expect((await act('hide', ctx.cookies.moderator, { note: 'x'.repeat(301) })).statusCode).toBe(400);
    expect((await send(ctx, 'POST', `${S}/00000000-0000-4000-8000-000000000000/hide`, ctx.cookies.moderator, { note: 'nobody' })).statusCode).toBe(404);
    expect((await send(ctx, 'POST', `${S}/not-a-uuid/hide`, ctx.cookies.moderator, { note: 'nobody' })).statusCode).toBe(404);
    expect((await ratings(ctx, p.slug)).count).toBe(1);
  });

  it('the author sees that it was taken down, never the staff note; the public sees nothing of it', async () => {
    const { ctx, p, id } = await reviewed();
    await send(ctx, 'POST', `${S}/${id}/hide`, ctx.cookies.moderator, { note: 'SECRET staff note' });
    const own = await list(ctx, p.slug, '', ctx.cookies.free);
    expect(own.json().viewer).toMatchObject({ canEdit: false, review: { status: 'hidden', counted: false } });
    expect(own.body).not.toMatch(/SECRET staff note/);
    expect((await list(ctx, p.slug)).json().reviews).toEqual([]);
    expect((await list(ctx, p.slug)).body).not.toMatch(/SECRET staff note|hidden/);
  });

  it('staff can list reviews by status with product and author, and page through them', async () => {
    const { ctx, p, id } = await reviewed();
    await post(ctx, ctx.cookies.premium, p.slug, GOOD);
    await send(ctx, 'POST', `${S}/${id}/hide`, ctx.cookies.moderator, { note: 'rude' });
    const all = (await get(ctx, S, ctx.cookies.moderator)).json();
    expect(all).toMatchObject({ total: 2, hasMore: false });
    const hidden = (await get(ctx, `${S}?status=hidden`, ctx.cookies.moderator)).json();
    expect(hidden.reviews).toHaveLength(1);
    expect(hidden.reviews[0]).toMatchObject({ id, status: 'hidden', note: 'rude', product: { slug: p.slug }, purchaseValid: true });
    expect(JSON.stringify(hidden)).not.toMatch(/@example\.com|user_id/);
    expect((await get(ctx, `${S}?limit=1&offset=1`, ctx.cookies.moderator)).json()).toMatchObject({ total: 2, hasMore: false });
    expect((await get(ctx, `${S}?status=bogus`, ctx.cookies.moderator)).statusCode).toBe(400);
  });
});

describe('abuse limits', () => {
  it('rate limits review submissions and, separately, edits', async () => {
    const ctx = await setup({ REVIEW_WRITES_PER_MINUTE: '2' });
    const p = await freeProductOwnedBy(ctx, ['free']);
    expect((await post(ctx, ctx.cookies.free, p.slug)).statusCode).toBe(201);
    expect((await post(ctx, ctx.cookies.free, p.slug)).statusCode).toBe(409); // still counts: refused attempts are attempts
    expect((await post(ctx, ctx.cookies.free, p.slug)).statusCode).toBe(429);
    expect((await put(ctx, ctx.cookies.free, p.slug, { ...GOOD, rating: 4 })).statusCode).toBe(200);
    expect((await put(ctx, ctx.cookies.free, p.slug, { ...GOOD, rating: 3 })).statusCode).toBe(200);
    expect((await put(ctx, ctx.cookies.free, p.slug, { ...GOOD, rating: 2 })).statusCode).toBe(429);
    expect((await ratings(ctx, p.slug)).average).toBe(3); // the refused edit changed nothing
  });
});
