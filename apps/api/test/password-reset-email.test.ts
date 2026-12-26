import { describe, expect, it } from 'vitest';
import { createBrevoMailer } from '../src/lib/mailer.js';
import { loadConfig } from '../src/config.js';
import { countRows, setup } from './helpers.js';

const cfg = { apiKey: 'test-key', from: 'no-reply@example.com', fromName: '4Hub', webUrl: 'https://example.com/', ttlMinutes: 30 };

describe('password reset email', () => {
  it('sends a one-time link on the public address', async () => {
    let sent: { url: string; init: RequestInit } | undefined;
    const mailer = createBrevoMailer(cfg, (async (url: string, init: RequestInit) => { sent = { url, init }; return new Response('{}', { status: 201 }); }) as unknown as typeof fetch);
    await mailer.sendPasswordReset('member@example.com', 'abc123');
    expect(sent!.url).toBe('https://api.brevo.com/v3/smtp/email');
    const body = JSON.parse(String(sent!.init.body));
    expect(body.to).toEqual([{ email: 'member@example.com' }]);
    expect(body.textContent).toContain('https://example.com/reset-password?token=abc123');
  });

  it('fails without putting the address or token in the error', async () => {
    const mailer = createBrevoMailer(cfg, (async () => new Response('member@example.com', { status: 401 })) as typeof fetch);
    await expect(mailer.sendPasswordReset('member@example.com', 'abc123')).rejects.toThrow(/^Email service answered 401$/);
  });

  it('requires a sender address when a key is set', () => {
    expect(() => loadConfig({ DATABASE_URL: 'memory', BREVO_API_KEY: 'x' })).toThrow(/EMAIL_FROM/);
  });

  it('stops after three live links for one account, answering the same way', async () => {
    const ctx = await setup({ AUTH_RATE_LIMIT_MAX: '50' });
    const ask = () => ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset/request', payload: { email: 'free@example.com' } });
    for (let i = 0; i < 5; i++) expect((await ask()).statusCode).toBe(202);
    expect(await countRows(ctx, 'password_reset_tokens')).toBe(3);
  });
});
