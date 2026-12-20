import { describe, expect, it } from 'vitest';
import { JPEG, PNG, createSignal, get, publishRequest, send, setup, signalPayload, uploadImages, countRows, type Ctx } from './helpers.js';

const publish = (ctx: Ctx, payload: unknown, images?: { data: Buffer; name?: string; type?: string }[]) => {
  const m = publishRequest(payload as Record<string, unknown>, images);
  return ctx.app.inject({ method: 'POST', url: '/api/admin/signals', headers: { ...m.headers, cookie: ctx.cookies.admin }, payload: m.payload });
};
const signalCount = (ctx: Ctx) => countRows(ctx, 'signals');
const imageCount = (ctx: Ctx) => countRows(ctx, 'signal_images');

describe('a signal cannot be published without a chart image', () => {
  it('refuses a plain JSON request and creates nothing', async () => {
    const ctx = await setup();
    const res = await send(ctx, 'POST', '/api/admin/signals', ctx.cookies.admin, signalPayload());
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('IMAGE_REQUIRED');
    expect(res.json().error.details.image).toMatch(/required/i);
    expect(await signalCount(ctx)).toBe(0);
  });

  it('refuses a multipart request that carries the signal but no file', async () => {
    const ctx = await setup();
    const res = await publish(ctx, signalPayload(), []);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('IMAGE_REQUIRED');
    expect(await signalCount(ctx)).toBe(0);
  });

  it('refuses a file that is not really an image (checked from its bytes, not its name or type)', async () => {
    const ctx = await setup();
    const res = await publish(ctx, signalPayload(), [{ data: Buffer.from('<script>alert(1)</script>'), name: 'chart.png', type: 'image/png' }]);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details.image).toMatch(/PNG, JPEG or WebP/);
    expect(await signalCount(ctx)).toBe(0);
  });

  it('refuses more than five images, and invalid signal data even when the image is fine, storing nothing', async () => {
    const ctx = await setup();
    // Too many files is refused either by the upload plugin's own file limit (413) or by our check (400): never accepted.
    expect([400, 413]).toContain((await publish(ctx, signalPayload(), Array.from({ length: 6 }, () => ({ data: PNG })))).statusCode);
    expect((await publish(ctx, signalPayload({ stopLoss: 'not a number' }))).statusCode).toBe(400);
    expect((await publish(ctx, signalPayload({ direction: 'buy', entry: 100, stopLoss: 120, takeProfit1: 110 }))).statusCode).toBe(400); // levels make no sense
    expect(await signalCount(ctx)).toBe(0);
    expect(await imageCount(ctx)).toBe(0);
  });

  it('publishes with one or several images, in order, in a single step', async () => {
    const ctx = await setup();
    const res = await publish(ctx, signalPayload(), [{ data: PNG }, { data: JPEG, name: 'b.jpg', type: 'image/jpeg' }]);
    expect(res.statusCode).toBe(201);
    expect(res.json().signal.images).toHaveLength(2);
    expect(res.json().updates[0]).toMatchObject({ kind: 'created' });
    expect(await signalCount(ctx)).toBe(1);
    expect(await imageCount(ctx)).toBe(2);
  });

  it('keeps the existing protection: premium images are not exposed to visitors or free members, the protected endpoint still checks access', async () => {
    const ctx = await setup();
    const sig = await createSignal(ctx); // premium
    const url = `/api/signals/${sig.id}`;
    const adminView = (await get(ctx, url, ctx.cookies.admin)).json().signal;
    expect(adminView.images).toHaveLength(1);
    for (const cookie of [undefined, ctx.cookies.free]) {
      const locked = (await get(ctx, url, cookie)).json().signal;
      expect(locked.locked).toBe(true);
      expect(locked.images ?? []).toHaveLength(0);
      expect(JSON.stringify(locked)).not.toContain('/images/');
      expect((await get(ctx, adminView.images[0].url, cookie)).statusCode).toBe(cookie ? 403 : 403);
    }
    expect((await get(ctx, adminView.images[0].url, ctx.cookies.premium)).statusCode).toBe(200);
  });

  it('does not let the last image be removed, but lets one be swapped (add the new one first)', async () => {
    const ctx = await setup();
    const sig = await createSignal(ctx);
    const imageId = (await get(ctx, `/api/signals/${sig.id}`, ctx.cookies.admin)).json().signal.images[0].id;
    const blocked = await send(ctx, 'DELETE', `/api/admin/signals/${sig.id}/images/${imageId}`, ctx.cookies.admin);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe('IMAGE_REQUIRED');
    expect((await uploadImages(ctx, sig.id, [{ data: JPEG, name: 'new.jpg', type: 'image/jpeg' }])).statusCode).toBe(201);
    expect((await send(ctx, 'DELETE', `/api/admin/signals/${sig.id}/images/${imageId}`, ctx.cookies.admin)).statusCode).toBe(204);
    expect((await get(ctx, `/api/signals/${sig.id}`, ctx.cookies.admin)).json().signal.images).toHaveLength(1);
  });

  it('leaves historical signals that have no image readable, and lets an administrator add one later', async () => {
    const ctx = await setup();
    const sig = await createSignal(ctx);
    await ctx.db.query('delete from signal_images where signal_id = $1', [sig.id]); // how a signal published before this rule looks
    const view = await get(ctx, `/api/signals/${sig.id}`, ctx.cookies.admin);
    expect(view.statusCode).toBe(200);
    expect(view.json().signal.images).toEqual([]);
    expect((await get(ctx, `/api/signals/${sig.id}`, ctx.cookies.premium)).statusCode).toBe(200);
    expect((await uploadImages(ctx, sig.id, [{ data: PNG }])).statusCode).toBe(201);
  });
});

describe('reactions', () => {
  const react = (ctx: Ctx, id: string, cookie: string | undefined, type?: string) =>
    type ? send(ctx, 'PUT', `/api/signals/${id}/reaction`, cookie, { type }) : send(ctx, 'DELETE', `/api/signals/${id}/reaction`, cookie);

  it('accepts exactly the five reactions and rejects the retired and unknown ones', async () => {
    const ctx = await setup();
    const sig = await createSignal(ctx, { visibility: 'free' });
    for (const t of ['disappointed', 'trophy', 'fire', 'nervous', 'strong']) expect((await react(ctx, sig.id, ctx.cookies.free, t)).statusCode, t).toBe(200);
    for (const t of ['like', 'target', 'heart', 'unknown', '🔥']) expect((await react(ctx, sig.id, ctx.cookies.free, t)).statusCode, t).toBe(400);
  });

  it('keeps one reaction per member: changing replaces it, removing clears it, repeating does not double count', async () => {
    const ctx = await setup();
    const sig = await createSignal(ctx, { visibility: 'free' });
    await react(ctx, sig.id, ctx.cookies.free, 'nervous');
    const again = await react(ctx, sig.id, ctx.cookies.free, 'nervous');
    expect(again.json().stats.reactions).toMatchObject({ nervous: 1, trophy: 0 });
    await react(ctx, sig.id, ctx.cookies.premium, 'nervous');
    const changed = await react(ctx, sig.id, ctx.cookies.free, 'trophy');
    expect(changed.json().stats.reactions).toMatchObject({ nervous: 1, trophy: 1, disappointed: 0, fire: 0, strong: 0 });
    expect(await countRows(ctx, 'signal_reactions')).toBe(2);
    const removed = await react(ctx, sig.id, ctx.cookies.free);
    expect(removed.json()).toMatchObject({ reaction: null });
    expect(removed.json().stats.reactions).toMatchObject({ nervous: 1, trophy: 0 });
    const detail = (await get(ctx, `/api/signals/${sig.id}`, ctx.cookies.premium)).json();
    expect(detail.signal.viewer.reaction).toBe('nervous');
  });

  it('survives simultaneous requests from one member without error or duplicates', async () => {
    const ctx = await setup();
    const sig = await createSignal(ctx, { visibility: 'free' });
    const results = await Promise.all(['fire', 'strong', 'fire', 'nervous'].map((t) => react(ctx, sig.id, ctx.cookies.free, t)));
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    expect(await countRows(ctx, 'signal_reactions')).toBe(1);
  });

  it('needs a session, and follows premium access: a free member cannot react to (or learn about) a premium signal', async () => {
    const ctx = await setup();
    const prem = await createSignal(ctx);
    expect((await react(ctx, prem.id, undefined, 'fire')).statusCode).toBe(401);
    expect((await react(ctx, prem.id, ctx.cookies.free, 'fire')).statusCode).toBe(403);
    expect((await react(ctx, prem.id, ctx.cookies.premium, 'fire')).statusCode).toBe(200);
  });

  it('never changes the official result or the track record', async () => {
    const ctx = await setup();
    const sig = await createSignal(ctx, { visibility: 'free' });
    await react(ctx, sig.id, ctx.cookies.free, 'trophy');
    await react(ctx, sig.id, ctx.cookies.premium, 'disappointed');
    const d = (await get(ctx, `/api/signals/${sig.id}`, ctx.cookies.free)).json().signal;
    expect(d).toMatchObject({ status: 'active', result: null, pips: null });
  });
});
