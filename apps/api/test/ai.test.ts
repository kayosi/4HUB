import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { AiProviderError, AnthropicProvider, type AiProvider, type AiRequest } from '../src/ai/provider.js';
import { DISCLAIMER } from '../src/ai/prompts.js';
import { LocalDiskStorage } from '../src/storage/index.js';
import { loadConfig } from '../src/config.js';
import { PNG, SECRET, countRows, createSignal, get, multipart, send, setup, type Ctx, type TestRole } from './helpers.js';

/** A recording stand-in for the model: tests assert what would be sent, never that a real model answered. */
class FakeAi implements AiProvider {
  model = 'fake-model';
  calls: AiRequest[] = [];
  fail: AiProviderError | null = null;
  async complete(req: AiRequest) {
    this.calls.push(req);
    await new Promise((r) => setTimeout(r, 5));
    if (this.fail) throw this.fail;
    return { text: 'An educational answer.', truncated: false, inputTokens: 10, outputTokens: 5 };
  }
  sent() { return JSON.stringify(this.calls.at(-1)); }
}

/** The normal seeded app, rebuilt over the same database with the fake provider (or none). */
async function withAi(env: Record<string, string> = {}, provider: AiProvider | null = new FakeAi()) {
  const base = await setup(env);
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'memory', LOG_LEVEL: 'silent', PAYMENT_PROVIDERS: 'mock', MOCK_PROVIDER_SECRET: 'test-sandbox-secret', AI_REQUESTS_PER_MINUTE: '1000', ...env });
  const app = await buildApp({ config, db: base.db, ai: provider, clock: base.clock.now, providers: base.registry, storage: new LocalDiskStorage(base.uploadDir) });
  return { ...base, app, ai: provider as FakeAi };
}
type T = Ctx & { ai: FakeAi };
const ask = (ctx: T, role: TestRole, message = 'What is a stop loss?', extra: Record<string, unknown> = {}) =>
  send(ctx, 'POST', '/api/ai/chat', ctx.cookies[role], { message, requestKey: randomUUID(), ...extra });
const chart = (ctx: T, role: TestRole, data: Buffer = PNG) => {
  const m = multipart([{ data }], { requestKey: randomUUID(), instrument: 'XAUUSD', timeframe: 'H1' }, 'image');
  return ctx.app.inject({ method: 'POST', url: '/api/ai/chart', headers: { ...m.headers, cookie: ctx.cookies[role] }, payload: m.payload });
};
const doc = (ctx: T, over: Record<string, unknown>) => send(ctx, 'POST', '/api/admin/ai/knowledge', ctx.cookies.admin, { title: 'Stop loss basics', body: 'A stop loss limits the loss on a trade.', category: 'education', access: 'free', status: 'published', ...over });

describe('4HUB AI: access and allowance', () => {
  it('refuses visitors', async () => {
    const ctx = await withAi();
    expect((await send(ctx, 'POST', '/api/ai/chat', undefined, { message: 'hello', requestKey: randomUUID() })).statusCode).toBe(401);
  });

  it('answers with a disclaimer and counts usage', async () => {
    const ctx = await withAi();
    const res = await ask(ctx, 'free');
    expect(res.statusCode).toBe(200);
    expect(res.json().message).toMatchObject({ disclaimer: DISCLAIMER, content: 'An educational answer.' });
    expect((await get(ctx, '/api/ai/status', ctx.cookies.free)).json()).toMatchObject({ used: 1, remaining: 4, premium: false });
  });

  it('enforces the free limit on the server, also for parallel requests', async () => {
    const ctx = await withAi({ AI_FREE_DAILY_LIMIT: '2' });
    const codes = (await Promise.all([1, 2, 3, 4, 5].map(() => ask(ctx, 'free')))).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 200, 429, 429, 429]);
    expect(ctx.ai.calls).toHaveLength(2);
    expect((await ask(ctx, 'free')).json().error.code).toBe('AI_LIMIT_REACHED');
    expect((await ask(ctx, 'premium')).statusCode).toBe(200);
    ctx.clock.advanceDays(1);
    expect((await ask(ctx, 'free')).statusCode).toBe(200);
  });

  it('does not charge or call again for a retried submission', async () => {
    const ctx = await withAi();
    const requestKey = randomUUID();
    const a = await ask(ctx, 'free', 'What is risk?', { requestKey });
    const b = await ask(ctx, 'free', 'What is risk?', { requestKey });
    expect(b.json().message.id).toBe(a.json().message.id);
    expect(ctx.ai.calls).toHaveLength(1);
    expect(await countRows(ctx, 'ai_usage')).toBe(1);
  });

  it('does not charge when the provider fails, and hides provider details', async () => {
    const ctx = await withAi();
    ctx.ai.fail = new AiProviderError('timeout');
    const res = await ask(ctx, 'free');
    expect(res.statusCode).toBe(504);
    expect(res.body).not.toContain('provider');
    expect(await countRows(ctx, 'ai_usage')).toBe(0);
    expect(await countRows(ctx, 'ai_conversations')).toBe(0);
  });

  it('says so when no provider is configured', async () => {
    const ctx = await withAi({}, null);
    expect((await get(ctx, '/api/ai/status', ctx.cookies.free)).json().configured).toBe(false);
    expect((await ask(ctx, 'free')).json().error.code).toBe('AI_NOT_CONFIGURED');
  });

  it('keeps conversations private and lets the owner delete them without refunding usage', async () => {
    const ctx = await withAi();
    const conversationId = (await ask(ctx, 'free')).json().conversationId;
    expect((await get(ctx, `/api/ai/conversations/${conversationId}`, ctx.cookies.premium)).statusCode).toBe(404);
    expect((await ask(ctx, 'premium', 'and then?', { conversationId })).statusCode).toBe(404);
    expect((await send(ctx, 'DELETE', `/api/ai/conversations/${conversationId}`, ctx.cookies.premium)).statusCode).toBe(404);
    expect((await get(ctx, `/api/ai/conversations/${conversationId}`, ctx.cookies.free)).json().messages).toHaveLength(2);
    expect((await send(ctx, 'DELETE', `/api/ai/conversations/${conversationId}`, ctx.cookies.free)).statusCode).toBe(204);
    expect(await countRows(ctx, 'ai_usage')).toBe(1);
  });
});

describe('4HUB AI: grounding', () => {
  it('admits there is no Golden Bull material, without a model call or a charge', async () => {
    const ctx = await withAi();
    const res = await ask(ctx, 'free', 'Explain the Golden Bull Strategy.');
    expect(res.json().message.content).toContain('don’t have any Golden Bull Strategy material');
    expect(res.json().message.disclaimer).toBe(DISCLAIMER);
    expect(ctx.ai.calls).toHaveLength(0);
    expect(await countRows(ctx, 'ai_usage')).toBe(0);
  });

  it('never sends premium or draft documents to a free member', async () => {
    const ctx = await withAi();
    await doc(ctx, {});
    await doc(ctx, { title: 'Premium stop loss', body: 'PREMIUM-RULE stop loss placement detail.', access: 'premium', category: 'golden_bull' });
    await doc(ctx, { title: 'Draft stop loss', body: 'DRAFT-RULE stop loss placement detail.', status: 'draft' });
    const free = await ask(ctx, 'free');
    expect(free.json().message.sources).toEqual(['Stop loss basics']);
    expect(ctx.ai.sent()).not.toMatch(/PREMIUM-RULE|DRAFT-RULE/);
    await ask(ctx, 'premium');
    expect(ctx.ai.sent()).toContain('PREMIUM-RULE');
    expect(ctx.ai.sent()).not.toContain('DRAFT-RULE');
  });

  it('lets only administrators manage the knowledge base', async () => {
    const ctx = await withAi();
    for (const role of ['free', 'premium', 'moderator'] as const) expect((await get(ctx, '/api/admin/ai/knowledge', ctx.cookies[role])).statusCode).toBe(403);
  });
});

describe('4HUB AI: signal explainer', () => {
  const explain = (ctx: T, role: TestRole, id: string) => send(ctx, 'POST', `/api/ai/signals/${id}/explain`, ctx.cookies[role], { requestKey: randomUUID() });

  it('uses the stored record, enforces premium access and leaves the signal unchanged', async () => {
    const ctx = await withAi();
    const s = await createSignal(ctx);
    const before = (await get(ctx, `/api/signals/${s.id}`, ctx.cookies.admin)).json().signal;
    expect((await explain(ctx, 'free', s.id)).statusCode).toBe(403);
    expect(ctx.ai.calls).toHaveLength(0);
    const res = await explain(ctx, 'premium', s.id);
    expect(res.statusCode).toBe(200);
    expect(res.json().message.content).toContain(`Entry: ${SECRET.entry}`);
    expect(res.json().message.content).toContain(SECRET.analysis);
    expect(ctx.ai.sent()).toContain(String(SECRET.stopLoss));
    expect((await get(ctx, `/api/signals/${s.id}`, ctx.cookies.admin)).json().signal.entry).toBe(before.entry);
  });

  it('states that no rationale was given instead of inventing one', async () => {
    const ctx = await withAi();
    const s = await createSignal(ctx, { visibility: 'free', analysis: undefined });
    expect((await explain(ctx, 'free', s.id)).json().message.content).toContain('did not provide a rationale');
  });

  it('does not put a locked signal into a free member’s chat', async () => {
    const ctx = await withAi();
    await createSignal(ctx);
    await ask(ctx, 'free', 'Explain the latest XAUUSD signal.');
    expect(ctx.ai.sent()).not.toContain(SECRET.analysis);
    expect(ctx.ai.sent()).not.toContain(String(SECRET.entry));
  });
});

describe('4HUB AI: chart and journal', () => {
  it('chart analysis is premium, validates the bytes and size, sends the image and stores none of it', async () => {
    const ctx = await withAi({ AI_IMAGE_MAX_MB: '0.001' });
    expect((await chart(ctx, 'free')).statusCode).toBe(403);
    expect((await chart(ctx, 'premium', Buffer.from('<svg/> not an image'))).statusCode).toBe(400);
    expect((await chart(ctx, 'premium', Buffer.concat([PNG, Buffer.alloc(5000)]))).statusCode).toBe(413);
    expect(ctx.ai.calls).toHaveLength(0);
    const res = await chart(ctx, 'premium');
    expect(res.statusCode).toBe(200);
    expect(res.json().message.disclaimer).toBe(DISCLAIMER);
    expect(ctx.ai.sent()).toContain('"type":"image"');
    expect(ctx.storedFiles()).toHaveLength(0);
    expect((await countRows(ctx, 'ai_messages', 'content like $1', [`%${PNG.toString('base64').slice(0, 20)}%`]))).toBe(0);
  });

  it('journal insights use only the signed-in member’s records', async () => {
    const ctx = await withAi();
    const entry = (role: TestRole, notes: string) => send(ctx, 'POST', '/api/journal/entries', ctx.cookies[role], { kind: 'general', title: notes, notes });
    expect((await entry('premium', 'MINE-note')).statusCode).toBe(201);
    expect((await entry('admin', 'THEIRS-note')).statusCode).toBe(201);
    const body = () => ({ question: 'What should I improve?', requestKey: randomUUID() });
    expect((await send(ctx, 'POST', '/api/ai/journal', ctx.cookies.free, body())).statusCode).toBe(403);
    const res = await send(ctx, 'POST', '/api/ai/journal', ctx.cookies.premium, body());
    expect(res.json().message.content).toContain('1 journal entry, 0 closed trades');
    expect(ctx.ai.sent()).toContain('MINE-note');
    expect(ctx.ai.sent()).not.toContain('THEIRS-note');
  });
});

describe('Anthropic adapter', () => {
  const provider = (reply: () => Response, seen: RequestInit[] = []) => new AnthropicProvider(
    { apiKey: 'test-key', model: 'm', maxTokens: 2000, effort: 'low', timeoutMs: 1000 },
    (async (_u: unknown, init: RequestInit) => { seen.push(init); return reply(); }) as typeof fetch);
  const req: AiRequest = { system: 's', messages: [{ role: 'user', content: [{ type: 'image', mediaType: 'image/png', data: 'AAAA' }] }] };

  it('sends an image block and reads text past thinking blocks', async () => {
    const seen: RequestInit[] = [];
    const out = await provider(() => Response.json({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'ok' }], stop_reason: 'end_turn' }), seen).complete(req);
    expect(out.text).toBe('ok');
    const sent = JSON.parse(String(seen[0]!.body));
    expect(sent.messages[0].content[0].source).toEqual({ type: 'base64', media_type: 'image/png', data: 'AAAA' });
    expect(sent).not.toHaveProperty('temperature');
  });

  it.each([
    ['busy', () => new Response('secret vendor detail', { status: 429 })],
    ['unavailable', () => new Response('x', { status: 401 })],
    ['refused', () => Response.json({ content: [], stop_reason: 'refusal' })],
    ['empty', () => Response.json({ nonsense: true })],
  ])('maps a %s reply to a safe category', async (reason, reply) => {
    await expect(provider(reply).complete(req)).rejects.toMatchObject({ reason });
  });
});

describe('courses', () => {
  it('groups published videos, hides empty and draft courses, and keeps videos when a course is deleted', async () => {
    const ctx = await withAi();
    const admin = ctx.cookies.admin;
    const list = async () => (await get(ctx, '/api/resources')).json();
    expect((await list()).courses).toEqual([]); // starter courses have no videos yet
    const course = (await send(ctx, 'POST', '/api/admin/courses', admin, { title: 'Price action', level: 'beginner' })).json().course;
    const video = await send(ctx, 'POST', '/api/admin/resources', admin, { title: 'Lesson one', url: 'https://youtu.be/dQw4w9WgXcQ', courseId: course.id });
    expect(video.statusCode).toBe(201);
    expect((await list()).courses.map((c: { title: string }) => c.title)).toEqual(['Price action']);
    await send(ctx, 'PATCH', `/api/admin/courses/${course.id}`, admin, { status: 'draft' });
    expect((await list())).toMatchObject({ courses: [], resources: [{ courseId: null }] });
    expect((await send(ctx, 'DELETE', `/api/admin/courses/${course.id}`, admin)).statusCode).toBe(204);
    expect((await list()).resources).toHaveLength(1);
    expect((await send(ctx, 'POST', '/api/admin/resources', admin, { title: 'Lesson two', url: 'https://youtu.be/dQw4w9WgXcQ', courseId: randomUUID() })).statusCode).toBe(404);
    expect((await send(ctx, 'POST', '/api/admin/courses', ctx.cookies.premium, { title: 'Nope', level: 'beginner' })).statusCode).toBe(403);
  });
});
