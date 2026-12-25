import { describe, expect, it, vi } from 'vitest';
import { mapInfrastructureError } from '../src/errorMap.js';
import { countRows, publishRequest, send, setup, signalPayload, type Ctx } from './helpers.js';

const publish = (ctx: Ctx, payload: Record<string, unknown>) => {
  const m = publishRequest(payload);
  return ctx.app.inject({ method: 'POST', url: '/api/admin/signals', headers: { ...m.headers, cookie: ctx.cookies.admin }, payload: m.payload });
};

describe('publishing failures are explained', () => {
  it('answers an unwritable upload folder with a specific error, a reference, no path, and no half-made signal', async () => {
    const ctx = await setup();
    vi.spyOn(ctx.app.storage, 'put').mockRejectedValue(Object.assign(new Error("EACCES: permission denied, open '/secret/path'"), { code: 'EACCES', syscall: 'open' }));
    const res = await publish(ctx, signalPayload());
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('STORAGE_UNAVAILABLE');
    expect(res.json().error.requestId).toBe(res.headers['x-request-id']);
    expect(res.body).not.toContain('/secret');
    expect(await countRows(ctx, 'signals')).toBe(0);
  });

  it('publishes once when the same request is sent twice', async () => {
    const ctx = await setup();
    const body = signalPayload({ publishKey: '7b1f0c9e-5d0a-4a8e-9a53-0d3a6a3f2c11' });
    const first = await publish(ctx, body);
    const again = await publish(ctx, body);
    expect([first.statusCode, again.statusCode]).toEqual([201, 200]);
    expect(again.json().signal.id).toBe(first.json().signal.id);
    expect(await countRows(ctx, 'signals')).toBe(1);
    expect(await countRows(ctx, 'signal_images')).toBe(1);
  });

  it('names the invalid fields', async () => {
    const ctx = await setup();
    const res = await publish(ctx, signalPayload({ entry: -1 }));
    expect(res.json().error.details).toHaveProperty('entry');
  });

  it('maps database faults without leaking them', () => {
    expect(mapInfrastructureError({ code: '42703' })?.code).toBe('DATABASE_SCHEMA_OUTDATED');
    expect(mapInfrastructureError({ code: 'ECONNREFUSED', syscall: 'connect' })?.code).toBe('DATABASE_UNAVAILABLE');
    expect(mapInfrastructureError(new Error('anything else'))).toBeNull();
  });

  it('serves a private journal calendar', async () => {
    const ctx = await setup();
    const get = (url: string, cookie?: string) => ctx.app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });
    await send(ctx, 'POST', '/api/journal/entries', ctx.cookies.free, { kind: 'day', periodStart: '2026-12-10', notes: 'x' });
    expect((await get('/api/journal/calendar?month=2026-12', ctx.cookies.free)).json()).toMatchObject({ journaled: ['2026-12-10'], currencies: [] });
    expect((await get('/api/journal/calendar?month=2026-12', ctx.cookies.premium)).json().journaled).toEqual([]);
    expect((await get('/api/journal/calendar?month=2026-12')).statusCode).toBe(401);
  });
});
