import { describe, expect, it } from 'vitest';
import { get, send, setup } from './helpers.js';

describe('social links', () => {
  it('lets only an administrator save https addresses on the platform’s own domain, and removes on empty', async () => {
    const ctx = await setup();
    const put = (cookie: string | undefined, platform: string, url: string) => send(ctx, 'PUT', `/api/admin/social-links/${platform}`, cookie, { url, handle: '@hub' });
    const list = async () => (await get(ctx, '/api/social-links')).json().links;
    expect((await put(ctx.cookies.premium, 'telegram', 'https://t.me/x')).statusCode).toBe(403);
    for (const bad of ['http://t.me/x', 'https://t.me.evil.example/x', 'https://evil.example/t.me', 'https://user:pw@t.me/x', 'javascript:alert(1)'])
      expect((await put(ctx.cookies.admin, 'telegram', bad)).statusCode, bad).toBe(400);
    expect((await put(ctx.cookies.admin, 'myspace', 'https://t.me/x')).statusCode).toBe(404);
    expect(await list()).toEqual([]);
    expect((await put(ctx.cookies.admin, 'youtube', 'https://www.youtube.com/@hub')).statusCode).toBe(200);
    expect((await put(ctx.cookies.admin, 'telegram', 'https://t.me/hub')).statusCode).toBe(200);
    expect((await put(ctx.cookies.admin, 'telegram', 'https://t.me/hub2')).statusCode).toBe(200);
    expect((await list()).map((l: { url: string }) => l.url)).toEqual(['https://t.me/hub2', 'https://www.youtube.com/@hub']);
    await put(ctx.cookies.admin, 'telegram', '');
    expect(await list()).toHaveLength(1);
  });
});
