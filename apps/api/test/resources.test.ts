import { describe, expect, it } from 'vitest';
import { countRows, get, makeApp, row, send, setup, type Ctx } from './helpers.js';
import { embedUrl, thumbnailUrl, watchUrl, youtubeIdFrom } from '../src/resources/youtube.js';

/** Prompt 7: public Resources (YouTube videos added by an administrator) and "I want to be trained" requests. */
const ID = 'dQw4w9WgXcQ';
const LINK = `https://www.youtube.com/watch?v=${ID}`;
const add = (ctx: Ctx, over: Record<string, unknown> = {}, cookie = ctx.cookies.admin) => send(ctx, 'POST', '/api/admin/resources', cookie, { title: 'How to read a candlestick chart', url: LINK, ...over });
const train = (ctx: Ctx, over: Record<string, unknown> = {}, cookie?: string) =>
  send(ctx, 'POST', '/api/training-requests', cookie, { name: 'Wanjiru Kamau', email: 'wanjiru@example.com', level: 'beginner', interest: 'instructor', ...over });

describe('YouTube links', () => {
  it.each([
    LINK, `youtube.com/watch?v=${ID}&t=42s&list=PL123`, `https://youtu.be/${ID}?si=abc`, `https://m.youtube.com/watch?v=${ID}`, `https://music.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/embed/${ID}`, `https://www.youtube.com/shorts/${ID}`, `https://www.youtube.com/live/${ID}?feature=share`,
    `https://www.youtube-nocookie.com/embed/${ID}`, `  https://youtu.be/${ID}  `, `http://www.youtube.com/watch?v=${ID}`,
  ])('takes the video id from %s', (link) => expect(youtubeIdFrom(link)).toBe(ID));

  it.each([
    '', '   ', 'javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', `ftp://youtube.com/watch?v=${ID}`, ID,
    `https://evil.example/watch?v=${ID}`, `https://youtube.com.evil.example/watch?v=${ID}`, `https://evilyoutube.com/watch?v=${ID}`,
    `https://evil.example/https://www.youtube.com/watch?v=${ID}`, `https://user:pw@www.youtube.com/watch?v=${ID}`,
    'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/watch?v=', 'https://www.youtube.com/playlist?list=PL123', 'https://www.youtube.com/', 'https://www.youtube.com/@somechannel',
    `https://youtu.be/${ID}"><script>alert(1)</script>`, `https://youtu.be/${ID}x`, `https://www.youtube.com/watch?v=${ID}${'a'.repeat(400)}`,
  ])('rejects %s', (link) => expect(youtubeIdFrom(link)).toBeNull());

  it('builds every address from the id alone', () => {
    expect(watchUrl(ID)).toBe(`https://www.youtube.com/watch?v=${ID}`);
    expect(embedUrl(ID)).toBe(`https://www.youtube-nocookie.com/embed/${ID}`);
    expect(thumbnailUrl(ID)).toBe(`https://i.ytimg.com/vi/${ID}/hqdefault.jpg`);
  });
});

describe('public resources list', () => {
  it('needs no sign-in, shows only published videos, in the administrator\'s order, with addresses built from the id', async () => {
    const ctx = await setup();
    await add(ctx, { title: 'Second video', sortOrder: 2 });
    await add(ctx, { title: 'First video', sortOrder: 1, url: 'https://youtu.be/aaaaaaaaaaa', description: 'Start here' });
    await add(ctx, { title: 'Hidden draft', status: 'draft', url: 'https://youtu.be/bbbbbbbbbbb' });

    const res = await get(ctx, '/api/resources');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toContain('public');
    const list = res.json().resources;
    expect(list.map((r: { title: string }) => r.title)).toEqual(['First video', 'Second video']);
    expect(list[0]).toMatchObject({ youtubeId: 'aaaaaaaaaaa', description: 'Start here', watchUrl: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', embedUrl: 'https://www.youtube-nocookie.com/embed/aaaaaaaaaaa', thumbnailUrl: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg' });
    expect(Object.keys(list[0]).sort()).toEqual(['courseId', 'createdAt', 'description', 'embedUrl', 'id', 'thumbnailUrl', 'title', 'watchUrl', 'youtubeId']); // no status, author or internal fields
    expect(res.body).not.toContain('Hidden draft');
  });

  it('is the same for visitors and members', async () => {
    const ctx = await setup();
    await add(ctx);
    expect((await get(ctx, '/api/resources', ctx.cookies.free)).json()).toEqual((await get(ctx, '/api/resources')).json());
  });

  it('returns an empty list, not an error, when there are no videos', async () => {
    const ctx = await setup();
    expect((await get(ctx, '/api/resources')).json()).toEqual({ courses: [], resources: [] });
  });
});

describe('administrator: managing videos', () => {
  it('is for administrators only', async () => {
    const ctx = await setup();
    const made = (await add(ctx)).json().resource;
    for (const cookie of [undefined, ctx.cookies.free, ctx.cookies.premium, ctx.cookies.moderator]) {
      const want = cookie ? 403 : 401;
      expect((await get(ctx, '/api/admin/resources', cookie)).statusCode).toBe(want);
      expect((await send(ctx, 'POST', '/api/admin/resources', cookie, { title: 'Sneaky video', url: LINK })).statusCode).toBe(want);
      expect((await send(ctx, 'PATCH', `/api/admin/resources/${made.id}`, cookie, { title: 'Changed by someone else' })).statusCode).toBe(want);
      expect((await send(ctx, 'DELETE', `/api/admin/resources/${made.id}`, cookie)).statusCode).toBe(want);
      expect((await get(ctx, '/api/admin/training-requests', cookie)).statusCode).toBe(want);
    }
    expect(await countRows(ctx, 'resources')).toBe(1);
    expect((await get(ctx, '/api/resources')).json().resources[0].title).toBe('How to read a candlestick chart');
  });

  it('adds a video from a pasted link and shows it in the administrator list with its preview address', async () => {
    const ctx = await setup();
    const res = await add(ctx, { url: `https://youtu.be/${ID}?si=share`, description: '  Basics  ' });
    expect(res.statusCode).toBe(201);
    expect(res.json().resource).toMatchObject({ title: 'How to read a candlestick chart', youtubeId: ID, status: 'published', sortOrder: 0, description: 'Basics', thumbnailUrl: thumbnailUrl(ID) });
    const list = (await get(ctx, '/api/admin/resources', ctx.cookies.admin)).json().resources;
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe('published');
  });

  it('lets drafts exist in the administrator list but not the public one, and publishes them on request', async () => {
    const ctx = await setup();
    const id = (await add(ctx, { status: 'draft' })).json().resource.id;
    expect((await get(ctx, '/api/admin/resources', ctx.cookies.admin)).json().resources).toHaveLength(1);
    expect((await get(ctx, '/api/resources')).json().resources).toHaveLength(0);
    expect((await send(ctx, 'PATCH', `/api/admin/resources/${id}`, ctx.cookies.admin, { status: 'published' })).statusCode).toBe(200);
    expect((await get(ctx, '/api/resources')).json().resources).toHaveLength(1);
    expect((await send(ctx, 'PATCH', `/api/admin/resources/${id}`, ctx.cookies.admin, { status: 'draft' })).statusCode).toBe(200);
    expect((await get(ctx, '/api/resources')).json().resources).toHaveLength(0);
  });

  it('edits the title, link, description and order; clears a description; keeps what was not sent', async () => {
    const ctx = await setup();
    const id = (await add(ctx, { description: 'Old text' })).json().resource.id;
    const r = await send(ctx, 'PATCH', `/api/admin/resources/${id}`, ctx.cookies.admin, { title: 'New title', url: 'https://youtu.be/ccccccccccc', sortOrder: 5, description: '' });
    expect(r.statusCode).toBe(200);
    expect(r.json().resource).toMatchObject({ title: 'New title', youtubeId: 'ccccccccccc', sortOrder: 5, description: null, status: 'published' });
    const again = await send(ctx, 'PATCH', `/api/admin/resources/${id}`, ctx.cookies.admin, { sortOrder: 6 });
    expect(again.json().resource).toMatchObject({ title: 'New title', youtubeId: 'ccccccccccc', sortOrder: 6 });
  });

  it('deletes a video', async () => {
    const ctx = await setup();
    const id = (await add(ctx)).json().resource.id;
    expect((await send(ctx, 'DELETE', `/api/admin/resources/${id}`, ctx.cookies.admin)).statusCode).toBe(204);
    expect((await get(ctx, '/api/resources')).json().resources).toHaveLength(0);
    expect((await send(ctx, 'DELETE', `/api/admin/resources/${id}`, ctx.cookies.admin)).statusCode).toBe(404);
  });

  it.each([
    ['a link that is not YouTube', { url: 'https://evil.example/watch?v=dQw4w9WgXcQ' }, 'url'],
    ['a script address', { url: 'javascript:alert(1)' }, 'url'],
    ['a playlist or channel page', { url: 'https://www.youtube.com/playlist?list=PL123' }, 'url'],
    ['an empty link', { url: '' }, 'url'],
    ['a too-short title', { title: 'Hi' }, 'title'],
    ['a too-long title', { title: 'x'.repeat(121) }, 'title'],
    ['a too-long description', { description: 'x'.repeat(501) }, 'description'],
    ['an unknown status', { status: 'archived' }, 'status'],
    ['a negative order', { sortOrder: -1 }, 'sortOrder'],
    ['an unexpected field', { createdBy: 'someone' }, '_'],
  ])('refuses %s with a field-level message', async (_n, over, field) => {
    const ctx = await setup();
    const res = await add(ctx, over);
    expect(res.statusCode).toBe(400);
    expect(Object.keys(res.json().error.details)).toContain(field);
    expect(await countRows(ctx, 'resources')).toBe(0);
  });

  it('refuses an empty edit, a bad id and an unknown id', async () => {
    const ctx = await setup();
    const id = (await add(ctx)).json().resource.id;
    expect((await send(ctx, 'PATCH', `/api/admin/resources/${id}`, ctx.cookies.admin, {})).statusCode).toBe(400);
    expect((await send(ctx, 'PATCH', '/api/admin/resources/not-an-id', ctx.cookies.admin, { title: 'Valid title' })).statusCode).toBe(404);
    expect((await send(ctx, 'PATCH', '/api/admin/resources/00000000-0000-4000-8000-000000000000', ctx.cookies.admin, { title: 'Valid title' })).statusCode).toBe(404);
  });

  it('returns markup in a title as plain text (the page renders text only), never as an address', async () => {
    const ctx = await setup();
    await add(ctx, { title: '<img src=x onerror=alert(1)> Basics' });
    const r = (await get(ctx, '/api/resources')).json().resources[0];
    expect(r.title).toBe('<img src=x onerror=alert(1)> Basics');
    expect(r.watchUrl.startsWith('https://www.youtube.com/watch?v=')).toBe(true);
  });

  it('writes an audit record for every change, with no personal data', async () => {
    const ctx = await setup();
    const id = (await add(ctx)).json().resource.id;
    await send(ctx, 'PATCH', `/api/admin/resources/${id}`, ctx.cookies.admin, { status: 'draft' });
    await send(ctx, 'DELETE', `/api/admin/resources/${id}`, ctx.cookies.admin);
    const actions = (await row<{ action: string }>(ctx, "select action from audit_log where entity_type = 'resource' order by created_at, action")).map((r) => r.action).sort();
    expect(actions).toEqual(['resource.created', 'resource.deleted', 'resource.updated']);
  });
});

describe('"I want to be trained" requests', () => {
  it('can be sent by a visitor with no account, and is stored lower-cased and trimmed', async () => {
    const ctx = await setup();
    const res = await train(ctx, { name: '  Wanjiru Kamau ', email: ' Wanjiru@Example.COM ', phone: '+254 712 345 678', message: 'I want weekend classes.' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ received: true });
    const [saved] = await row<Record<string, unknown>>(ctx, 'select * from training_requests');
    expect(saved).toMatchObject({ name: 'Wanjiru Kamau', email: 'wanjiru@example.com', phone: '+254 712 345 678', level: 'beginner', interest: 'instructor', status: 'new', user_id: null });
  });

  it('links the request to the signed-in member automatically', async () => {
    const ctx = await setup();
    expect((await train(ctx, { email: 'free@example.com' }, ctx.cookies.free)).statusCode).toBe(201);
    const [saved] = await row<{ user_id: string | null }>(ctx, 'select user_id from training_requests');
    expect(saved!.user_id).not.toBeNull();
  });

  it.each([
    ['no name', { name: '' }, 'name'], ['a bad email', { email: 'not-an-email' }, 'email'], ['a bad phone number', { phone: 'call me maybe' }, 'phone'],
    ['an unknown level', { level: 'expert' }, 'level'], ['an unknown interest', { interest: 'everything' }, 'interest'],
    ['a too-long message', { message: 'x'.repeat(1001) }, 'message'], ['an unexpected field', { role: 'admin' }, '_'],
  ])('refuses %s', async (_n, over, field) => {
    const ctx = await setup();
    const res = await train(ctx, over);
    expect(res.statusCode).toBe(400);
    expect(Object.keys(res.json().error.details)).toContain(field);
    expect(await countRows(ctx, 'training_requests')).toBe(0);
  });

  it('treats an empty optional phone as not given', async () => {
    const ctx = await setup();
    expect((await train(ctx, { phone: '' })).statusCode).toBe(201);
    expect((await row<{ phone: string | null }>(ctx, 'select phone from training_requests'))[0]!.phone).toBeNull();
  });

  it('pretends to succeed for a bot (hidden field filled) and stores nothing', async () => {
    const ctx = await setup();
    const res = await train(ctx, { website: 'https://spam.example' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ received: true });
    expect(await countRows(ctx, 'training_requests')).toBe(0);
  });

  it('answers a repeat from the same address the same way but stores it once while the first is open', async () => {
    const ctx = await setup();
    expect((await train(ctx)).statusCode).toBe(201);
    expect((await train(ctx, { message: 'again' })).statusCode).toBe(201);
    expect(await countRows(ctx, 'training_requests')).toBe(1);
    const id = (await row<{ id: string }>(ctx, 'select id from training_requests'))[0]!.id;
    await send(ctx, 'PATCH', `/api/admin/training-requests/${id}`, ctx.cookies.admin, { status: 'closed' });
    expect((await train(ctx, { message: 'a new question' })).statusCode).toBe(201); // once handled, a new request is welcome
    expect(await countRows(ctx, 'training_requests')).toBe(2);
  });

  it('is rate limited per address, so the open form cannot be used to flood the administrators', async () => {
    const ctx = await setup({ TRAINING_REQUESTS_PER_HOUR: '3' });
    const send1 = (i: number) => train(ctx, { email: `person${i}@example.com` });
    for (let i = 0; i < 3; i++) expect((await send1(i)).statusCode).toBe(201);
    expect((await send1(3)).statusCode).toBe(429);
    expect(await countRows(ctx, 'training_requests')).toBe(3);
  });

  it('is refused from a foreign website (the browser origin check applies to visitors too)', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'POST', url: '/api/training-requests', headers: { origin: 'https://evil.example' }, payload: { name: 'Mallory', email: 'm@example.com', level: 'beginner', interest: 'both' } });
    expect(res.statusCode).toBe(403);
  });
});

describe('administrator: reading training requests', () => {
  it('lists them newest first with the count still to answer, filters by status and records who handled them', async () => {
    const ctx = await setup();
    await train(ctx, { email: 'a@example.com', name: 'Alice A' });
    await train(ctx, { email: 'b@example.com', name: 'Bob B', interest: 'resources', level: 'advanced', phone: '0712345678' });
    const all = (await get(ctx, '/api/admin/training-requests', ctx.cookies.admin)).json();
    expect(all.total).toBe(2);
    expect(all.newCount).toBe(2);
    expect(all.requests[0]).toMatchObject({ name: 'Bob B', email: 'b@example.com', phone: '0712345678', level: 'advanced', interest: 'resources', status: 'new', isMember: false });

    const id = all.requests[0].id;
    const patched = await send(ctx, 'PATCH', `/api/admin/training-requests/${id}`, ctx.cookies.admin, { status: 'contacted' });
    expect(patched.statusCode).toBe(200);
    const after = (await get(ctx, '/api/admin/training-requests?status=new', ctx.cookies.admin)).json();
    expect(after).toMatchObject({ total: 1, newCount: 1 });
    expect(after.requests[0].name).toBe('Alice A');
    expect((await send(ctx, 'PATCH', `/api/admin/training-requests/${id}`, ctx.cookies.admin, { status: 'banana' })).statusCode).toBe(400);
    expect((await send(ctx, 'PATCH', '/api/admin/training-requests/00000000-0000-4000-8000-000000000000', ctx.cookies.admin, { status: 'closed' })).statusCode).toBe(404);
  });

  it('keeps names, emails and phone numbers out of the audit trail', async () => {
    const ctx = await setup();
    await train(ctx, { name: 'Private Person', email: 'private.person@example.com', phone: '0799000111' });
    const id = (await row<{ id: string }>(ctx, 'select id from training_requests'))[0]!.id;
    await send(ctx, 'PATCH', `/api/admin/training-requests/${id}`, ctx.cookies.admin, { status: 'contacted' });
    const audit = JSON.stringify(await row(ctx, "select * from audit_log where entity_type = 'training_request'"));
    expect(audit).toContain('training_request.updated');
    expect(audit).not.toMatch(/Private Person|private\.person|0799000111/);
    const adminAudit = await get(ctx, '/api/admin/audit-logs?action=training_request.updated', ctx.cookies.admin);
    expect(adminAudit.body).not.toMatch(/Private Person|private\.person|0799000111/);
  });
});

describe('security headers for the Resources page', () => {
  it('allow YouTube previews, the privacy-enhanced player and the TradingView widget hosts, and nothing else new', async () => {
    const { app } = await makeApp();
    const csp = String((await app.inject({ method: 'GET', url: '/api/health' })).headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toMatch(/img-src 'self' data: https:\/\/i\.ytimg\.com(;|$)/);
    expect(csp).toMatch(/frame-src https:\/\/www\.youtube-nocookie\.com https:\/\/www\.tradingview-widget\.com https:\/\/widgets\.tradingview-widget\.com(;|$)/);
    expect(csp).toMatch(/script-src 'self' https:\/\/widgets\.tradingview-widget\.com(;|$)/); // scripts only from this site and the TradingView widget host
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
    expect(csp).toContain("frame-ancestors 'self'"); // nobody can embed 4HUB elsewhere
    expect(csp).not.toMatch(/youtube\.com(?!-)|googlevideo|\*/); // no wildcard, no regular youtube.com frames
  });
});
