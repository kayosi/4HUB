import { beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, countRows, createSignal, get, loginCookie, pay, seedUser, send, setup, type Ctx } from './helpers.js';

type Prefs = { newSignals: boolean; signalUpdates: boolean; announcements: boolean };
let ctx: Ctx;
let n = 0;
/** A fresh member with their own session, so tests never share preference state. */
async function member() {
  n += 1;
  const email = `pref${n}@example.com`;
  const u = await seedUser(ctx.db, 'free', email);
  return { id: u.id, cookie: await loginCookie(ctx.app, email) };
}
const setPrefs = (cookie: string, prefs: Prefs) => send(ctx, 'PATCH', '/api/me', cookie, { notificationPrefs: prefs });
const prefsOf = async (cookie: string) => (await get(ctx, '/api/me', cookie)).json().user.notificationPrefs as Prefs;
const count = (userId: string, type: string) => countRows(ctx, 'notifications', 'user_id = $1 and type = $2', [userId, type]);
const ALL_ON: Prefs = { newSignals: true, signalUpdates: true, announcements: true };
const ALL_OFF: Prefs = { newSignals: false, signalUpdates: false, announcements: false };
const adminSend = (method: 'POST' | 'PATCH', url: string, body?: unknown) => send(ctx, method, url, ctx.cookies.admin, body);
const announce = (important = false) => adminSend('POST', '/api/admin/announcements', { title: `News ${++n}`, body: 'Something to know.', important });

beforeAll(async () => { ctx = await setup(); });

describe('the preferences a member can save', () => {
  it('starts new accounts with signals on and announcements off', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/register', payload: { email: 'brandnew@example.com', password: PASSWORD, displayName: 'Brand New' } });
    expect(res.statusCode).toBe(201);
    expect(res.json().user.notificationPrefs).toEqual({ newSignals: true, signalUpdates: true, announcements: false });
  });

  it('saves a change for the signed-in member only, and returns the saved state', async () => {
    const a = await member(); const b = await member();
    const res = await setPrefs(a.cookie, { newSignals: false, signalUpdates: true, announcements: true });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.notificationPrefs).toEqual({ newSignals: false, signalUpdates: true, announcements: true });
    expect(await prefsOf(a.cookie)).toEqual({ newSignals: false, signalUpdates: true, announcements: true });
    expect(await prefsOf(b.cookie)).toEqual({ newSignals: true, signalUpdates: true, announcements: false }); // untouched
  });

  it('cannot be used to change another member\'s preferences', async () => {
    const a = await member(); const b = await member();
    const res = await send(ctx, 'PATCH', '/api/me', a.cookie, { id: b.id, userId: b.id, notificationPrefs: ALL_OFF });
    expect(res.statusCode).toBeLessThan(500);
    expect(await prefsOf(b.cookie)).toEqual({ newSignals: true, signalUpdates: true, announcements: false });
  });

  it('requires a session', async () => {
    expect((await send(ctx, 'PATCH', '/api/me', undefined, { notificationPrefs: ALL_OFF })).statusCode).toBe(401);
  });

  it.each([
    ['a missing preference', { newSignals: true, signalUpdates: true }],
    ['a non-boolean value', { newSignals: 'yes', signalUpdates: true, announcements: false }],
    ['null', { newSignals: null, signalUpdates: true, announcements: false }],
    ['not an object', 'everything'],
  ])('rejects %s and changes nothing', async (_l, bad) => {
    const m = await member();
    expect((await send(ctx, 'PATCH', '/api/me', m.cookie, { notificationPrefs: bad })).statusCode).toBe(400);
    expect(await prefsOf(m.cookie)).toEqual({ newSignals: true, signalUpdates: true, announcements: false });
  });

  it('stores only the three known preferences', async () => {
    const m = await member();
    await send(ctx, 'PATCH', '/api/me', m.cookie, { notificationPrefs: { ...ALL_ON, marketing: true, isAdmin: true } });
    expect(Object.keys(await prefsOf(m.cookie)).sort()).toEqual(['announcements', 'newSignals', 'signalUpdates']);
  });

  it('can be saved on their own without touching the rest of the profile', async () => {
    const m = await member();
    await send(ctx, 'PATCH', '/api/me', m.cookie, { displayName: 'Keep This Name' });
    await setPrefs(m.cookie, ALL_OFF);
    const user = (await get(ctx, '/api/me', m.cookie)).json().user;
    expect(user.displayName).toBe('Keep This Name');
    expect(user.notificationPrefs).toEqual(ALL_OFF);
  });
});

describe('preferences decide who is notified, from the moment they are saved', () => {
  it('stops "new signal" notices when switched off, and resumes when switched back on', async () => {
    const m = await member(); const other = await member();
    await setPrefs(m.cookie, { ...ALL_ON, newSignals: false });
    await createSignal(ctx, { asset: 'xauusd', visibility: 'free' });
    expect(await count(m.id, 'signal.published')).toBe(0);
    expect(await count(other.id, 'signal.published')).toBe(1); // everyone else still hears

    await setPrefs(m.cookie, { ...ALL_ON, newSignals: true });
    await createSignal(ctx, { asset: 'eurusd', visibility: 'free' });
    expect(await count(m.id, 'signal.published')).toBe(1); // only the one created after switching back on
    expect(await count(other.id, 'signal.published')).toBe(2);
  });

  it('treats new signals and signal updates as separate choices', async () => {
    const onlyNew = await member(); const onlyUpdates = await member();
    await setPrefs(onlyNew.cookie, { newSignals: true, signalUpdates: false, announcements: false });
    await setPrefs(onlyUpdates.cookie, { newSignals: false, signalUpdates: true, announcements: false });
    const sig = await createSignal(ctx, { asset: 'gbpusd', visibility: 'free' });
    await adminSend('PATCH', `/api/admin/signals/${sig.id}`, { stopLoss: 2345.55 });
    await adminSend('POST', `/api/admin/signals/${sig.id}/close`, { result: 'sl_hit' });
    expect([await count(onlyNew.id, 'signal.published'), await count(onlyNew.id, 'signal.updated'), await count(onlyNew.id, 'signal.closed')]).toEqual([1, 0, 0]);
    expect([await count(onlyUpdates.id, 'signal.published'), await count(onlyUpdates.id, 'signal.updated'), await count(onlyUpdates.id, 'signal.closed')]).toEqual([0, 1, 1]);
  });

  it('delivers announcements only to members who opted in, unless the announcement is important', async () => {
    const optedIn = await member(); const optedOut = await member();
    await setPrefs(optedIn.cookie, { ...ALL_OFF, announcements: true });
    await setPrefs(optedOut.cookie, { ...ALL_ON, announcements: false });

    const normal = (await announce(false)).json().announcement.id as string;
    const important = (await announce(true)).json().announcement.id as string;
    const got = async (uid: string, id: string) => countRows(ctx, 'notifications', 'user_id = $1 and dedupe_key = $2', [uid, `announcement:${id}`]);
    expect([await got(optedIn.id, normal), await got(optedIn.id, important)]).toEqual([1, 1]);
    expect([await got(optedOut.id, normal), await got(optedOut.id, important)]).toEqual([0, 1]); // important reaches everyone
  });

  it('applies a change to the very next event, with no delay or caching', async () => {
    const m = await member();
    for (const on of [false, true, false]) {
      await setPrefs(m.cookie, { ...ALL_ON, newSignals: on });
      const before = await count(m.id, 'signal.published');
      await createSignal(ctx, { asset: 'usdjpy', visibility: 'free' });
      expect(await count(m.id, 'signal.published')).toBe(before + (on ? 1 : 0));
    }
  });

  it('keeps notifications that already exist when a preference is switched off', async () => {
    const m = await member();
    await createSignal(ctx, { asset: 'audusd', visibility: 'free' });
    expect(await count(m.id, 'signal.published')).toBe(1);
    await setPrefs(m.cookie, ALL_OFF);
    expect(await count(m.id, 'signal.published')).toBe(1);
    expect((await get(ctx, '/api/notifications', m.cookie)).json().notifications.length).toBeGreaterThanOrEqual(1);
  });

  it('never lets a member switch off payment, subscription or moderation notices', async () => {
    const m = await member();
    await setPrefs(m.cookie, ALL_OFF);
    // A payment and the subscription it activates:
    const r = await pay(ctx, m.cookie);
    expect(await count(m.id, 'payment.succeeded')).toBe(1);
    expect(await count(m.id, 'subscription.activated')).toBe(1);
    expect(r.id).toBeTruthy();
    // An account restriction:
    await adminSend('POST', `/api/admin/users/${m.id}/restrictions`, { type: 'muted', reason: 'Testing preferences' });
    expect(await count(m.id, 'community.restricted')).toBe(1);
  });

  it('keeps one member\'s choices from affecting anyone else', async () => {
    const quiet = await member(); const loud = await member();
    await setPrefs(quiet.cookie, ALL_OFF);
    await setPrefs(loud.cookie, ALL_ON);
    await createSignal(ctx, { asset: 'nzdusd', visibility: 'free' });
    expect(await count(quiet.id, 'signal.published')).toBe(0);
    expect(await count(loud.id, 'signal.published')).toBe(1);
  });
});
