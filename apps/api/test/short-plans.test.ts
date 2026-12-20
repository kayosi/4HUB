import { describe, expect, it } from 'vitest';
import { get, pay, row, send, setup, sigLocked, createSignal, checkoutReq } from './helpers.js';

const DAY = 86_400_000;
const subscription = async (ctx: Awaited<ReturnType<typeof setup>>, email: string) =>
  (await row<{ current_period_start: Date; current_period_end: Date }>(ctx,
    'select s.current_period_start, s.current_period_end from subscriptions s join users u on u.id = s.user_id where u.email = $1', [email]))[0];
const emailOf = async (ctx: Awaited<ReturnType<typeof setup>>, role: 'free') =>
  (await row<{ email: string }>(ctx, 'select email from users where role = $1 order by created_at limit 1', [role]))[0]!.email;

describe('daily and weekly plans (added next to monthly)', () => {
  it('are offered by the server, with the server\'s own prices and durations', async () => {
    const ctx = await setup();
    const { plans } = (await get(ctx, '/api/billing/plans')).json() as { plans: { code: string; priceMinor: number; durationDays: number | null; tier: string; isActive: boolean }[] };
    const by = Object.fromEntries(plans.map((p) => [p.code, p]));
    expect(by.premium_daily).toMatchObject({ durationDays: 1, tier: 'premium', isActive: true });
    expect(by.premium_weekly).toMatchObject({ durationDays: 7, tier: 'premium', isActive: true });
    expect(by.premium_monthly).toMatchObject({ durationDays: 30, priceMinor: 150000 }); // the existing plan is untouched
    // The placeholder prices make a longer plan genuinely cheaper per day (the page's "best value" claim is computed from this).
    const perDay = (c: string) => by[c]!.priceMinor / by[c]!.durationDays!;
    expect(perDay('premium_monthly')).toBeLessThan(perDay('premium_weekly'));
    expect(perDay('premium_weekly')).toBeLessThan(perDay('premium_daily'));
  });

  it('keep every existing plan: nothing was removed, renamed or repriced', async () => {
    const ctx = await setup();
    const plans = await row<{ code: string; price_minor: number; duration_days: number | null; is_active: boolean }>(ctx, 'select code, price_minor, duration_days, is_active from plans order by sort_order');
    const by = Object.fromEntries(plans.map((p) => [p.code, p]));
    expect(by.free).toMatchObject({ price_minor: 0, duration_days: null });
    expect(by.premium_quarterly).toMatchObject({ price_minor: 390000, duration_days: 90, is_active: true });
    expect(by.premium_yearly).toMatchObject({ price_minor: 1400000, duration_days: 365, is_active: true });
  });

  it.each([['premium_daily', 1], ['premium_weekly', 7], ['premium_monthly', 30]])('%s grants exactly %i day(s) through the normal payment and webhook path', async (code, days) => {
    const ctx = await setup();
    const res = await pay(ctx, ctx.cookies.free, code);
    expect(res.res.statusCode).toBe(200);
    const sub = (await subscription(ctx, await emailOf(ctx, 'free')))!;
    expect(new Date(sub.current_period_end).getTime() - new Date(sub.current_period_start).getTime()).toBe(days * DAY);
  });

  it('expire on time: access works inside the period and ends (after the grace period) once it has passed', async () => {
    const ctx = await setup();
    const sig = await createSignal(ctx);
    await pay(ctx, ctx.cookies.free, 'premium_daily');
    expect(await sigLocked(ctx, sig.id, ctx.cookies.free)).toBe(false);
    ctx.clock.advanceMs(DAY - 60_000); // 1 minute before the day is up
    expect(await sigLocked(ctx, sig.id, ctx.cookies.free)).toBe(false);
    ctx.clock.advanceDays(30); // far past period end and any grace period
    expect(await sigLocked(ctx, sig.id, ctx.cookies.free)).toBe(true);
  });

  it('charge what the server says: a price or duration sent by the client is refused, and the stored price is what is charged', async () => {
    const ctx = await setup();
    const tampered = await checkoutReq(ctx, ctx.cookies.free, { planCode: 'premium_daily', provider: 'mock', priceMinor: 1, durationDays: 365 });
    expect(tampered.statusCode).toBe(400); // strict body: no mass assignment
    expect(Number((await row<{ c: string }>(ctx, 'select count(*) as c from payments'))[0]!.c)).toBe(0);
    expect((await checkoutReq(ctx, ctx.cookies.free, { planCode: 'premium_daily', provider: 'mock' })).statusCode).toBe(201);
    const [payment] = await row<{ amount_minor: number; plan_snapshot: { durationDays: number } }>(ctx, 'select amount_minor, plan_snapshot from payments');
    expect(payment!.amount_minor).toBe(20000);
    expect(payment!.plan_snapshot.durationDays).toBe(1);
  });

  it('follow the admin: a changed price is what checkout charges, and a deactivated plan cannot be bought', async () => {
    const ctx = await setup();
    const [plan] = await row<{ id: string }>(ctx, "select id from plans where code = 'premium_weekly'");
    const patch = await send(ctx, 'PATCH', `/api/admin/plans/${plan!.id}`, ctx.cookies.admin, { priceMinor: 55000 });
    expect(patch.statusCode).toBe(200);
    expect((await checkoutReq(ctx, ctx.cookies.free, { planCode: 'premium_weekly', provider: 'mock' })).statusCode).toBe(201);
    expect((await row<{ amount_minor: number }>(ctx, 'select amount_minor from payments'))[0]!.amount_minor).toBe(55000);
    await send(ctx, 'PATCH', `/api/admin/plans/${plan!.id}`, ctx.cookies.admin, { isActive: false });
    expect((await checkoutReq(ctx, ctx.cookies.premium, { planCode: 'premium_weekly', provider: 'mock' })).statusCode).toBe(400);
  });
});
