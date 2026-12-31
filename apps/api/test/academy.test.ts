import { describe, expect, it } from 'vitest';
import { setup, get, send, row, countRows, type Ctx } from './helpers.js';
import type { AccountInfo, Mt5Gateway, Snapshot } from '../src/academy/mt5.js';
import { Mt5Error } from '../src/academy/mt5.js';

const KEY = Buffer.alloc(32, 7).toString('base64');
const PASSWORD = 'Inv3stor-only!';

/** TEST DOUBLE ONLY. It stands in for the MT5 bridge; nothing like it exists in the application. */
function fakeMt5() {
  const state = { account: {} as Partial<AccountInfo>, snapshot: {} as Partial<Snapshot>, down: false };
  const base = (login: string, server: string): AccountInfo => ({ login, server, accountType: 'demo', readOnly: true, currency: 'USD', balanceMinor: 1_000_000, equityMinor: 1_000_000, tradeCount: 0, openPositions: 0 });
  let now = () => new Date();
  const gateway: Mt5Gateway = {
    verify: async (c) => ({ ...base(c.login, c.server), ...state.account }),
    snapshot: async (c) => {
      if (state.down) throw new Mt5Error('The MT5 service could not be reached.');
      return { ...base(c.login, c.server), asOf: now().toISOString(), deals: [], positions: [], equity: [], ...state.snapshot };
    },
  };
  return { gateway, state, clock: (f: () => Date) => { now = f; } };
}

async function world() {
  const mt5 = fakeMt5();
  const ctx = await setup({ MT5_CREDENTIAL_KEY: KEY }, { mt5: mt5.gateway });
  mt5.clock(ctx.clock.now);
  const admin = (method: 'POST' | 'PUT', url: string, body: unknown) => send(ctx, method, `/api/admin/academy${url}`, ctx.cookies.admin, body);
  const courseId = (await admin('POST', '/courses', { title: 'Trading Programme', status: 'published' })).json().id as string;
  const moduleId = (await admin('POST', '/modules', { courseId, title: 'Basics' })).json().id as string;
  const lessonId = (await admin('POST', '/lessons', { moduleId, title: 'Risk', content: 'Always use a stop.', status: 'published' })).json().id as string;
  const questions = [{ type: 'truefalse', prompt: 'Use a stop loss?', explanation: 'SECRET-WHY', options: [{ text: 'True', correct: true }, { text: 'False' }] }];
  expect((await admin('PUT', '/assessments', { lessonId, status: 'published', settings: { passMark: 70, maxAttempts: 2, retryWaitMinutes: 60 }, questions })).statusCode).toBe(200);
  expect((await admin('PUT', '/assessments', { courseId, status: 'published', settings: { passMark: 80, durationMinutes: 10, maxAttempts: 3 }, questions })).statusCode).toBe(200);
  const assessmentId = async (slot: string) => (await row<{ id: string }>(ctx, 'select id from assessments where slot = $1', [slot]))[0]!.id;
  return { ...ctx, mt5, admin, courseId, lessonId, quiz: await assessmentId(`lesson:${lessonId}`), exam: await assessmentId(`final:${courseId}`) };
}
type World = Awaited<ReturnType<typeof world>>;

const me = (w: Ctx, method: 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown, who: 'free' | 'premium' = 'free') => send(w, method, `/api/academy${url}`, w.cookies[who], body);
const read = async (w: Ctx, url: string, who: 'free' | 'premium' = 'free') => (await get(w, `/api/academy${url}`, w.cookies[who])).json();
const begin = async (w: World, assessment: string) => (await me(w, 'POST', `/assessments/${assessment}/attempts`)).json().attempt;
const answer = (attempt: { questions: { id: string; options: { id: string; text: string }[] }[] }, pick: string) =>
  ({ answers: Object.fromEntries(attempt.questions.map((q) => [q.id, q.options.find((o) => o.text === pick)!.id])) });
const sit = async (w: World, assessment: string, pick = 'True') => {
  const a = await begin(w, assessment);
  return me(w, 'POST', `/attempts/${a.id}/submit`, answer(a, pick));
};
const passCourse = async (w: World) => { await me(w, 'POST', '/enroll'); await sit(w, w.quiz); await sit(w, w.exam); };
const connectBody = { login: '5000123', server: 'Broker-Demo', investorPassword: PASSWORD, consent: true };

describe('course and automatic grading', () => {
  it('grades on the server, hides answers until submitted, and refuses a second submission', async () => {
    const w = await world();
    expect((await me(w, 'POST', `/assessments/${w.quiz}/attempts`)).statusCode).toBe(403); // not enrolled
    await me(w, 'POST', '/enroll');
    const a = await begin(w, w.quiz);
    expect(JSON.stringify(a)).not.toMatch(/SECRET-WHY|"correct"/);
    const done = await me(w, 'POST', `/attempts/${a.id}/submit`, answer(a, 'True'));
    expect(done.json()).toMatchObject({ attempt: { score: 100, passed: true } });
    expect((await me(w, 'POST', `/attempts/${a.id}/submit`, answer(a, 'True'))).statusCode).toBe(409);
    expect((await me(w, 'POST', `/attempts/${a.id}/submit`, { ...answer(a, 'True'), score: 100 })).statusCode).toBe(400);
    expect((await read(w, '/course')).progress).toMatchObject({ percent: 100, passed: 1, remaining: 0 });
    expect((await me(w, 'POST', `/lessons/${w.lessonId}/complete`)).statusCode).toBe(409); // cannot self-mark
    expect((await get(w, `/api/academy/attempts/${a.id}`, w.cookies.premium)).statusCode).toBe(404); // another student
  });

  it('enforces the waiting period and the attempt limit, keeping history', async () => {
    const w = await world();
    await me(w, 'POST', '/enroll');
    expect((await sit(w, w.quiz, 'False')).json().attempt.passed).toBe(false);
    expect((await me(w, 'POST', `/assessments/${w.quiz}/attempts`)).statusCode).toBe(409);
    w.clock.advanceMs(61 * 60_000);
    await sit(w, w.quiz, 'False');
    w.clock.advanceMs(61 * 60_000);
    expect((await me(w, 'POST', `/assessments/${w.quiz}/attempts`)).json().error.message).toBe('No attempts remain.');
    expect((await read(w, `/lessons/${w.lessonId}`)).assessment.attempts).toHaveLength(2);
  });

  it('keeps the exam locked until every required lesson is passed', async () => {
    const w = await world();
    await me(w, 'POST', '/enroll');
    expect((await me(w, 'POST', `/assessments/${w.exam}/attempts`)).json().error.code).toBe('LOCKED');
    expect((await read(w, '/status')).exam.state).toBe('locked');
    await sit(w, w.quiz);
    expect((await read(w, '/status')).exam.state).toBe('available');
    expect((await sit(w, w.exam, 'False')).json().attempt.passed).toBe(false);
    expect((await read(w, '/status')).challenge.state).toBe('locked');
    expect((await me(w, 'POST', '/challenge/connect', connectBody)).statusCode).toBe(409);
  });

  it('submits a timed exam with only the saved answers once the time is up', async () => {
    const w = await world();
    await me(w, 'POST', '/enroll'); await sit(w, w.quiz);
    const a = await begin(w, w.exam);
    expect((await begin(w, w.exam)).id).toBe(a.id); // an interruption resumes the same attempt
    w.clock.advanceMs(11 * 60_000);
    expect((await me(w, 'POST', `/attempts/${a.id}/submit`, answer(a, 'True'))).statusCode).toBe(409); // too late
    expect((await read(w, `/attempts/${a.id}`)).attempt).toMatchObject({ status: 'submitted', autoSubmitted: true, passed: false, score: 0 });
  });
});

describe('demo challenge and certificate', () => {
  it('verifies the account, encrypts the investor password and never returns it', async () => {
    const w = await world();
    await passCourse(w);
    for (const bad of [{ accountType: 'real' as const }, { readOnly: false }, { balanceMinor: 999_999 }, { currency: 'EUR' }, { tradeCount: 1 }]) {
      w.mt5.state.account = bad;
      expect((await me(w, 'POST', '/challenge/connect', connectBody)).statusCode).toBe(422);
    }
    expect(await countRows(w, 'demo_challenges')).toBe(0);
    w.mt5.state.account = {};
    const res = await me(w, 'POST', '/challenge/connect', connectBody);
    expect(res.statusCode).toBe(201);
    const stored = (await row<{ credential_cipher: string }>(w, 'select credential_cipher from demo_challenges'))[0]!.credential_cipher;
    expect(stored).toMatch(/^v1\./);
    const page = await get(w, '/api/academy/challenge', w.cookies.free);
    for (const body of [res.body, page.body, stored]) expect(body).not.toContain(PASSWORD);
    expect((await get(w, `/api/admin/academy/students/${w.users.free.id}`, w.cookies.admin)).body).not.toContain('v1.');
    await me(w, 'DELETE', '/challenge/credential');
    expect((await row(w, 'select credential_cipher from demo_challenges'))[0]).toEqual({ credential_cipher: null });
  });

  it('does not fail a student for a connection problem', async () => {
    const w = await world();
    await passCourse(w);
    await me(w, 'POST', '/challenge/connect', connectBody);
    w.mt5.state.down = true;
    expect((await me(w, 'POST', '/challenge/sync')).statusCode).toBe(502);
    expect((await read(w, '/challenge')).challenge).toMatchObject({ status: 'in_progress', lastSyncStatus: 'error' });
  });

  it('fails on a breach, keeps the record, and issues no certificate', async () => {
    const w = await world();
    await passCourse(w);
    await me(w, 'POST', '/challenge/connect', connectBody);
    w.clock.advanceMs(60_000);
    w.mt5.state.snapshot = { balanceMinor: 1_000_000, equityMinor: 960_000 };
    await me(w, 'POST', '/challenge/sync');
    const page = await read(w, '/challenge');
    expect(page.challenge).toMatchObject({ status: 'failed', connected: false });
    expect(page.violations.map((v: { rule: string }) => v.rule)).toContain('daily_loss');
    expect(page.startBlock).toMatch(/Retries are not enabled/);
    expect((await read(w, '/certificate')).certificate).toBeNull();
    expect((await get(w, '/api/academy/certificate/pdf', w.cookies.free)).statusCode).toBe(403);
    expect(await countRows(w, 'notifications', "type = 'academy.challenge_failed'")).toBe(1);
  });

  it('passes from broker data, journals each trade once, then certifies and verifies publicly', async () => {
    const w = await world();
    await passCourse(w);
    await me(w, 'POST', '/challenge/connect', connectBody);
    const deals: Snapshot['deals'] = []; const positions: Snapshot['positions'] = [];
    const start = w.clock.now().getTime();
    for (let i = 0; i < 20; i++) {
      const open = new Date(start + i * 86_400_000 + 1000).toISOString(); const close = new Date(start + i * 86_400_000 + 60_000).toISOString();
      const d = { positionId: `${i}`, type: 'buy' as const, commissionMinor: 0, swapMinor: 0, feeMinor: 0 };
      deals.push({ ...d, ticket: `${i}a`, time: open, entry: 'in', profitMinor: 0 }, { ...d, ticket: `${i}b`, time: close, entry: 'out', profitMinor: 4000 });
      positions.push({ positionId: `${i}`, symbol: 'EURUSD', direction: 'buy', openedAt: open, closedAt: close, volume: '0.50', entryPrice: '1.10000', exitPrice: '1.10080', stopLoss: '1.09900', takeProfit: null, stopHistory: [{ at: open, stopLoss: '1.09900' }], stopHistoryComplete: true, tickSize: '0.00001', tickValue: '1' });
    }
    w.clock.advanceDays(19); w.clock.advanceMs(120_000);
    w.mt5.state.snapshot = { balanceMinor: 1_080_000, equityMinor: 1_080_000, deals, positions };
    expect((await me(w, 'POST', '/challenge/sync')).json().challenge.status).toBe('passed');
    expect(await countRows(w, 'certificates')).toBe(1); // issued on the pass, without anyone opening the page

    const journal = await read(w, '/challenge/journal');
    expect(journal.summary).toMatchObject({ count: 20, winners: 20, netMinor: 80_000 });
    expect(await countRows(w, 'journal_trades')).toBe(20);
    // The student's notes go through the existing journal; imported facts have no write route at all.
    const note = await send(w, 'POST', '/api/journal/entries', w.cookies.free, { kind: 'trade', tradeId: journal.trades[0].id, strategy: 'Breakout', marketConditions: 'Trending', followedPlan: true });
    expect(note.statusCode).toBe(201);
    expect((await read(w, '/challenge/journal')).trades[0].note).toMatchObject({ marketConditions: 'Trending', followedPlan: true });

    const cert = (await read(w, '/certificate')).certificate;
    expect((await read(w, '/certificate')).certificate.number).toBe(cert.number);
    expect(await countRows(w, 'certificates')).toBe(1);
    const pdf = await get(w, '/api/academy/certificate/pdf', w.cookies.free);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.startsWith('%PDF-1.4')).toBe(true);
    const verify = await get(w, `/api/certificates/verify/${cert.code}`);
    expect(Object.keys(verify.json().certificate).sort()).toEqual(['awardedAt', 'code', 'issuer', 'name', 'number', 'program', 'status', 'title']);
    expect(verify.body).not.toMatch(/example\.com|5000123/);
    expect((await get(w, '/api/certificates/verify/nope')).statusCode).toBe(404);
    const id = (await row<{ id: string }>(w, 'select id from certificates'))[0]!.id;
    await w.admin('POST', `/certificates/${id}/revoke`, { reason: 'Issued in error' });
    expect((await get(w, `/api/certificates/verify/${cert.code}`)).json().certificate.status).toBe('revoked');
  });

  it('holds an unverifiable result for an administrator, whose decision is recorded', async () => {
    const w = await world();
    await passCourse(w);
    await me(w, 'POST', '/challenge/connect', connectBody);
    w.clock.advanceMs(60_000);
    w.mt5.state.snapshot = { balanceMinor: 1_000_100, equityMinor: 1_000_100 };
    await me(w, 'POST', '/challenge/sync');
    const page = await read(w, '/challenge');
    expect(page.challenge).toMatchObject({ status: 'in_progress', reviewRequired: true });
    const vid = page.violations[0].id;
    expect((await me(w, 'POST', `/violations/${vid}/review`, {})).statusCode).toBe(404); // no student route
    expect((await w.admin('POST', `/violations/${vid}/review`, { decision: 'dismissed', note: 'Broker rounding' })).statusCode).toBe(200);
    expect((await read(w, '/challenge')).challenge.reviewRequired).toBe(false);
    expect(await countRows(w, 'audit_log', "action = 'challenge.violation_dismissed'")).toBe(1);
  });

  it('says so, and accepts no password, when no MT5 bridge is configured', async () => {
    const w = await world();
    await passCourse(w);
    w.app.mt5.gateway = null;
    expect((await read(w, '/challenge')).connectionAvailable).toBe(false);
    expect((await me(w, 'POST', '/challenge/connect', connectBody)).json().error.code).toBe('MT5_NOT_CONFIGURED');
    expect(await countRows(w, 'demo_challenges')).toBe(0);
  });
});
