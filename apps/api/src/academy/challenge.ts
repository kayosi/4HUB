import { randomUUID } from 'node:crypto';
import { withTransaction, type Db } from '../db/index.js';
import { AppError, conflict, notFound } from '../errors.js';
import { audit } from '../billing/repo.js';
import { ingestTrades, recordSyncFailure } from '../journal/ingest.js';
import type { ProviderTrade } from '../journal/provider.js';
import { issueIfEligible } from './certificate.js';
import { DEFAULT_RULES, evaluate, outcome, type Data, type Deal, type Finding, type Position, type Rules } from './challengeRules.js';
import { gates, type Ctx } from './course.js';
import { Mt5Error, seal, unseal, type Credentials, type Mt5Gateway, type Snapshot } from './mt5.js';

type Q = Pick<Db, 'query'>;
export interface ChallengeRow {
  id: string; user_id: string; course_id: string; number: number; status: 'in_progress' | 'passed' | 'failed'; review_required: boolean; rules: Rules;
  account_key: string; account_id: string | null; login: string; server: string; credential_cipher: string | null; started_at: Date; ended_at: Date | null;
  last_sync_at: Date | null; last_sync_status: 'ok' | 'error' | null; metrics: ReturnType<typeof evaluate>['metrics'] | null;
}
export interface ViolationRow {
  id: string; challenge_id: string; rule: string; ref: string; occurred_at: Date; observed: string; allowed: string; explanation: string;
  status: 'confirmed' | 'review' | 'dismissed'; resolved_note: string | null;
}
export interface Mt5Deps { gateway: Mt5Gateway | null; key: string | undefined }

export async function getRules(db: Q): Promise<Rules> {
  return (await db.query<{ rules: Rules }>('select rules from challenge_settings where id = 1')).rows[0]?.rules ?? DEFAULT_RULES;
}

export const latestChallenge = async (db: Q, userId: string) =>
  (await db.query<ChallengeRow>('select * from demo_challenges where user_id = $1 order by started_at desc, number desc limit 1', [userId])).rows[0];
export const violationsFor = async (db: Q, challengeId: string) =>
  (await db.query<ViolationRow>('select * from challenge_violations where challenge_id = $1 order by occurred_at', [challengeId])).rows;

/** Never returns the credential, only whether one is held. */
export const challengeView = (c: ChallengeRow) => ({
  id: c.id, number: c.number, status: c.status, reviewRequired: c.review_required, login: c.login, server: c.server, connected: c.credential_cipher !== null,
  startedAt: c.started_at, endedAt: c.ended_at, lastSyncAt: c.last_sync_at, lastSyncStatus: c.last_sync_status, metrics: c.metrics,
});
export const violationView = (v: ViolationRow) => ({
  id: v.id, rule: v.rule, ref: v.ref, occurredAt: v.occurred_at, observed: v.observed, allowed: v.allowed, explanation: v.explanation, status: v.status, note: v.resolved_note,
});

function configured(mt5: Mt5Deps): { gateway: Mt5Gateway; key: string } {
  if (!mt5.gateway || !mt5.key) throw new AppError(503, 'MT5_NOT_CONFIGURED', 'MT5 account connection is not available yet. Do not send your password to anyone.');
  return { gateway: mt5.gateway, key: mt5.key };
}
const reach = async <T>(p: Promise<T>): Promise<T> => {
  try { return await p; } catch (err) {
    throw new AppError(502, 'MT5_UNAVAILABLE', err instanceof Mt5Error ? err.message : 'The MT5 service could not be reached.');
  }
};
const refuse = (message: string) => new AppError(422, 'MT5_REJECTED', message);

/** Why this person may not start (or restart) now; null when they may. */
export async function startBlock(ctx: Ctx, userId: string): Promise<string | null> {
  const g = await gates(ctx.db, userId);
  if (!g.challengeUnlocked) return 'Pass your final examination to unlock.';
  const prev = g.challenge;
  if (!prev) return null;
  if (prev.status === 'in_progress') return 'A challenge is already running.';
  if (prev.status === 'passed') return 'You have already passed the Demo Challenge.';
  const rules = await getRules(ctx.db);
  const r = rules.retry;
  if (!r.enabled) return 'Retries are not enabled. Contact the academy team.';
  if (r.maxAttempts !== null && prev.number >= r.maxAttempts) return 'No challenge attempts remain.';
  const opens = new Date(prev.ended_at!.getTime() + r.waitDays * 86_400_000);
  if (opens > ctx.now()) return `You can restart after ${opens.toISOString().slice(0, 10)}.`;
  if (r.examRetakeRequired) {
    const again = (await ctx.db.query(
      `select 1 from assessment_attempts t join assessments a on a.id = t.assessment_id
       where t.user_id = $1 and a.slot = $2 and t.passed = true and t.started_at > $3`, [userId, `final:${g.course!.id}`, prev.ended_at])).rows.length;
    if (!again) return 'Pass the final examination again before restarting.';
  }
  return null;
}

export async function connect(ctx: Ctx, mt5: Mt5Deps, userId: string, creds: Credentials): Promise<ChallengeRow> {
  const { gateway, key } = configured(mt5);
  const running = await latestChallenge(ctx.db, userId);
  const reconnecting = running?.status === 'in_progress' && running.credential_cipher === null;
  if (!reconnecting) { const why = await startBlock(ctx, userId); if (why) throw conflict(why); }
  const rules = reconnecting ? running.rules : await getRules(ctx.db);
  const accountKey = `${creds.server.toLowerCase()}:${creds.login}`;
  if (reconnecting && accountKey !== running.account_key) throw refuse('Reconnect the same account this challenge started with.');

  const info = await reach(gateway.verify(creds));
  if (info.login !== creds.login) throw refuse('The account returned does not match the account number you entered.');
  if (info.accountType !== 'demo') throw refuse('Only MT5 demo accounts can be used.');
  if (!info.readOnly) throw refuse('This password allows trading. Enter the investor (read-only) password, and change your main password now that it has been typed here.');

  if (reconnecting) {
    await ctx.db.query('update demo_challenges set credential_cipher = $2 where id = $1', [running.id, seal(key, running.id, creds.investorPassword)]);
    return (await latestChallenge(ctx.db, userId))!;
  }
  if (info.currency !== rules.currency) throw refuse(`The account currency must be ${rules.currency}.`);
  if (info.balanceMinor !== rules.startingBalanceMinor || info.equityMinor !== rules.startingBalanceMinor)
    throw refuse(`The starting balance must be exactly ${rules.currency} ${(rules.startingBalanceMinor / 100).toFixed(2)}.`);
  if (info.tradeCount > 0 || info.openPositions > 0) throw refuse('Use a new demo account with no trades or open positions.');
  const used = (await ctx.db.query<{ user_id: string }>('select user_id from demo_challenges where account_key = $1', [accountKey])).rows;
  if (used.some((u) => u.user_id !== userId)) throw refuse('This MT5 account cannot be used.');
  if (used.length && rules.retry.newAccountRequired) throw refuse('A new demo account is required for another attempt.');

  const g = await gates(ctx.db, userId);
  const id = randomUUID(); const now = ctx.now(); const external = accountKey;
  await withTransaction(ctx.db, async (tx) => {
    await tx.query(
      `insert into trading_accounts (id, user_id, provider, external_account_id, label, currency, timezone, status, consented_at)
       values ($1,$2,'mt5-bridge',$3,'Demo Challenge',$4,$5,'connected',$6) on conflict (user_id, provider, external_account_id) do update set status = 'connected', consented_at = excluded.consented_at`,
      [randomUUID(), userId, external, info.currency, rules.timezone, now]);
    const account = (await tx.query<{ id: string }>("select id from trading_accounts where user_id = $1 and provider = 'mt5-bridge' and external_account_id = $2", [userId, external])).rows[0]!;
    await tx.query(
      `insert into demo_challenges (id, user_id, course_id, number, status, rules, account_key, active_user, active_account, account_id, login, server, credential_cipher, started_at)
       values ($1,$2,$3,$4,'in_progress',$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [id, userId, g.course!.id, (g.challenge?.number ?? 0) + 1, JSON.stringify(rules), accountKey, userId, accountKey, account.id, creds.login, creds.server, seal(key, id, creds.investorPassword), now]);
    await audit(tx, { actorId: userId, action: 'challenge.started', entityType: 'demo_challenge', entityId: id, data: {} });
  });
  await ctx.events.emit('academy.notice', { userId, kind: 'mt5_connected', key: `challenge:${id}` });
  return (await latestChallenge(ctx.db, userId))!;
}

async function storeSnapshot(db: Q, c: ChallengeRow, s: Snapshot) {
  const since = c.started_at.toISOString();
  for (const d of s.deals.filter((x) => x.time >= since)) {
    await db.query('insert into challenge_deals (challenge_id, ticket, data) values ($1,$2,$3) on conflict (challenge_id, ticket) do update set data = excluded.data', [c.id, d.ticket, JSON.stringify(d)]);
  }
  for (const p of s.positions.filter((x) => x.openedAt >= since)) {
    const old = (await db.query<{ data: Position }>('select data from challenge_positions where challenge_id = $1 and position_id = $2', [c.id, p.positionId])).rows[0]?.data;
    // Stop observations only accumulate: a later, tidier feed cannot erase an earlier missing or wider stop.
    const history = new Map([...(old?.stopHistory ?? []), ...p.stopHistory].map((h) => [`${h.at}|${h.stopLoss}`, h]));
    const list = [...history.values()].sort((a, b) => a.at.localeCompare(b.at));
    if (!p.closedAt && list.length && list.at(-1)!.stopLoss !== p.stopLoss) list.push({ at: s.asOf, stopLoss: p.stopLoss });
    const data: Position = { ...p, stopHistory: list, // A current stop with no history of it means the feed is incomplete, whatever it claims.
      stopHistoryComplete: p.stopHistoryComplete && (old?.stopHistoryComplete ?? true) && !(list.length === 0 && p.stopLoss !== null) };
    await db.query('insert into challenge_positions (challenge_id, position_id, data) values ($1,$2,$3) on conflict (challenge_id, position_id) do update set data = excluded.data', [c.id, p.positionId, JSON.stringify(data)]);
  }
  for (const e of [...s.equity, { at: s.asOf, balanceMinor: s.balanceMinor, equityMinor: s.equityMinor }].filter((x) => x.at >= since)) {
    await db.query('insert into challenge_equity (challenge_id, at, balance_minor, equity_minor) values ($1,$2,$3,$4) on conflict (challenge_id, at) do nothing', [c.id, new Date(e.at), e.balanceMinor, e.equityMinor]);
  }
}

async function loadData(db: Q, c: ChallengeRow, current: { balanceMinor: number; equityMinor: number; asOf: string }): Promise<Data> {
  const deals = (await db.query<{ data: Deal }>('select data from challenge_deals where challenge_id = $1', [c.id])).rows.map((r) => r.data);
  const positions = (await db.query<{ data: Position }>('select data from challenge_positions where challenge_id = $1', [c.id])).rows.map((r) => r.data);
  const samples = (await db.query<{ at: Date; balance_minor: number; equity_minor: number }>('select at, balance_minor, equity_minor from challenge_equity where challenge_id = $1 order by at', [c.id])).rows
    .map((r) => ({ at: r.at.toISOString(), balanceMinor: r.balance_minor, equityMinor: r.equity_minor }));
  return { deals, positions, samples, currentBalanceMinor: current.balanceMinor, currentEquityMinor: current.equityMinor, asOf: current.asOf };
}

/** Evaluates stored data, records new findings (never rewriting old ones) and moves the status. Runs inside the caller's transaction. */
async function judge(db: Q, c: ChallengeRow, current: { balanceMinor: number; equityMinor: number; asOf: string }, now: Date) {
  const data = await loadData(db, c, current);
  const { findings, metrics } = evaluate(c.rules, data, c.started_at.toISOString());
  const known = new Set((await violationsFor(db, c.id)).map((v) => `${v.rule}|${v.ref}`));
  const fresh: Finding[] = findings.filter((f) => !known.has(`${f.rule}|${f.ref}`));
  for (const f of fresh) {
    await db.query(
      `insert into challenge_violations (id, challenge_id, rule, ref, occurred_at, observed, allowed, explanation, status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (challenge_id, rule, ref) do nothing`,
      [randomUUID(), c.id, f.rule, f.ref, new Date(f.occurredAt), f.observed, f.allowed, f.explanation, f.status]);
  }
  const standing = (await violationsFor(db, c.id)).filter((v) => v.status !== 'dismissed') as { status: 'confirmed' | 'review' }[];
  const result = outcome(c.rules, metrics, standing);
  const ended = result.status !== 'in_progress';
  const updated = (await db.query(
    `update demo_challenges set status = $2, review_required = $3, metrics = $4${ended ? ', ended_at = $5, credential_cipher = null, active_user = null, active_account = null' : ''}
     where id = $1 and status = 'in_progress' returning id`,
    [c.id, result.status, result.reviewRequired, JSON.stringify(metrics), ...(ended ? [now] : [])])).rows.length > 0;
  return { fresh, status: result.status, changed: updated && ended };
}

async function announce(ctx: Ctx, c: ChallengeRow, r: { fresh: Finding[]; status: string; changed: boolean }) {
  if (r.fresh.some((f) => f.status === 'confirmed')) await ctx.events.emit('academy.notice', { userId: c.user_id, kind: 'rule_breached', key: `challenge:${c.id}` });
  if (r.changed) await ctx.events.emit('academy.notice', { userId: c.user_id, kind: r.status === 'passed' ? 'challenge_passed' : 'challenge_failed', key: `challenge:${c.id}` });
  if (r.changed && r.status === 'passed') await issueIfEligible(ctx, c.user_id);
}

export function journalTrades(data: Pick<Data, 'deals' | 'positions'>, currency: string): ProviderTrade[] {
  return data.positions.map((p) => {
    const deals = data.deals.filter((d) => d.positionId === p.positionId);
    const sum = (k: 'profitMinor' | 'commissionMinor' | 'swapMinor' | 'feeMinor') => deals.reduce((s, d) => s + d[k], 0);
    // Displayed values only; grading never reads the journal copy.
    return {
      providerTradeId: p.positionId, symbol: p.symbol, direction: p.direction, volume: Number(p.volume), openedAt: new Date(p.openedAt),
      closedAt: p.closedAt ? new Date(p.closedAt) : null, entryPrice: Number(p.entryPrice), exitPrice: p.exitPrice === null ? null : Number(p.exitPrice),
      stopLoss: p.stopLoss === null ? null : Number(p.stopLoss), takeProfit: p.takeProfit === null ? null : Number(p.takeProfit),
      profitMinor: p.closedAt ? sum('profitMinor') : null, commissionMinor: sum('commissionMinor'), swapMinor: sum('swapMinor'), feeMinor: sum('feeMinor'), currency,
    };
  });
}

/** Fetches from the broker and grades. A connection problem only marks the sync as failed; it never fails the student. */
export async function sync(ctx: Ctx, mt5: Mt5Deps, challengeId: string): Promise<void> {
  const { gateway, key } = configured(mt5);
  const c = (await ctx.db.query<ChallengeRow>('select * from demo_challenges where id = $1', [challengeId])).rows[0];
  if (!c || c.status !== 'in_progress' || !c.credential_cipher) return;
  let s: Snapshot;
  try {
    s = await gateway.snapshot({ login: c.login, server: c.server, investorPassword: unseal(key, c.id, c.credential_cipher) }, c.started_at);
    if (s.login !== c.login || s.accountType !== 'demo' || !s.readOnly) throw new Mt5Error('The account no longer matches the read-only demo account that was verified.');
  } catch (err) {
    await ctx.db.query("update demo_challenges set last_sync_status = 'error', last_sync_at = $2 where id = $1", [c.id, ctx.now()]);
    if (c.account_id) await recordSyncFailure(ctx.db, c.account_id, 'Demo Challenge synchronisation failed');
    await ctx.events.emit('academy.notice', { userId: c.user_id, kind: 'sync_failed', key: `challenge:${c.id}:${ctx.now().toISOString().slice(0, 10)}` });
    throw new AppError(502, 'MT5_UNAVAILABLE', err instanceof Mt5Error ? err.message : 'We could not synchronise your account. Your challenge is unaffected.');
  }
  const current = { balanceMinor: s.balanceMinor, equityMinor: s.equityMinor, asOf: s.asOf };
  const result = await withTransaction(ctx.db, async (tx) => {
    await storeSnapshot(tx, c, s);
    const r = await judge(tx, c, current, ctx.now());
    await tx.query("update demo_challenges set last_sync_status = 'ok', last_sync_at = $2 where id = $1", [c.id, ctx.now()]);
    return r;
  });
  if (c.account_id) await ingestTrades(ctx.db, c.user_id, c.account_id, journalTrades(await loadData(ctx.db, c, current), c.rules.currency));
  await announce(ctx, c, result);
}

export async function syncAll(ctx: Ctx, mt5: Mt5Deps, log: { error: (o: object, m: string) => void }) {
  if (!mt5.gateway || !mt5.key) return;
  const { rows } = await ctx.db.query<{ id: string }>("select id from demo_challenges where status = 'in_progress' and credential_cipher is not null");
  for (const r of rows) await sync(ctx, mt5, r.id).catch((err: Error) => log.error({ challengeId: r.id, reason: err.message }, 'challenge sync failed'));
}

/** Deletes the stored investor password. The challenge and its history remain; the same account can be reconnected. */
export async function disconnect(ctx: Ctx, userId: string) {
  const c = await latestChallenge(ctx.db, userId);
  if (!c?.credential_cipher) throw notFound('No connected account');
  await ctx.db.query('update demo_challenges set credential_cipher = null where id = $1', [c.id]);
  await audit(ctx.db, { actorId: userId, action: 'challenge.disconnected', entityType: 'demo_challenge', entityId: c.id, data: {} });
}

/** An administrator settles a "needs review" finding. Confirmed breaches can never be dismissed. */
export async function review(ctx: Ctx, adminId: string, violationId: string, decision: 'dismissed' | 'confirmed', note: string) {
  const out = await withTransaction(ctx.db, async (tx) => {
    const v = (await tx.query<ViolationRow>(
      "update challenge_violations set status = $2, resolved_by = $3, resolved_note = $4 where id = $1 and status = 'review' returning *",
      [violationId, decision, adminId, note])).rows[0];
    if (!v) throw conflict('Only a finding that is waiting for review can be decided.');
    const c = (await tx.query<ChallengeRow>('select * from demo_challenges where id = $1', [v.challenge_id])).rows[0]!;
    await audit(tx, { actorId: adminId, action: `challenge.violation_${decision}`, entityType: 'demo_challenge', entityId: c.id, data: { rule: v.rule, note } });
    if (c.status !== 'in_progress' || !c.metrics) return null;
    const m = c.metrics;
    return { c, r: await judge(tx, c, { balanceMinor: m.balanceMinor, equityMinor: m.equityMinor, asOf: m.asOf }, ctx.now()) };
  });
  if (out) await announce(ctx, out.c, out.r);
}
