import { randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { withTransaction, type Db } from '../db/index.js';
import { can, type AuthUser } from '../auth/access.js';
import type { Config } from '../config.js';
import { WriteLimiter } from '../chat/limiter.js';
import { AppError, notFound } from '../errors.js';
import { AiProviderError, type AiProvider, type AiRequest } from './provider.js';
import { DISCLAIMER, type AiKind } from './prompts.js';

export interface ConversationRow { id: string; user_id: string; title: string; created_at: Date; updated_at: Date }
export interface MessageRow { id: string; conversation_id: string; position: number; role: 'user' | 'assistant'; kind: AiKind; content: string; sources: string; created_at: Date }

export const messageView = (m: MessageRow) => ({
  id: m.id, role: m.role, kind: m.kind, content: m.content, createdAt: m.created_at,
  ...(m.role === 'assistant' ? { sources: JSON.parse(m.sources) as string[], disclaimer: DISCLAIMER } : {}),
});

const FAILURES = {
  timeout: [504, 'AI_TIMEOUT', '4HUB AI took too long to answer. This did not use your allowance; please try again.'],
  busy: [503, 'AI_BUSY', '4HUB AI is busy right now. This did not use your allowance; please try again shortly.'],
  unavailable: [502, 'AI_UNAVAILABLE', '4HUB AI could not answer right now. This did not use your allowance; please try again.'],
  refused: [422, 'AI_DECLINED', '4HUB AI could not help with that request. Try rephrasing it. This did not use your allowance.'],
  empty: [502, 'AI_UNAVAILABLE', '4HUB AI returned no answer. This did not use your allowance; please try again.'],
} as const;

export interface RunInput {
  user: AuthUser; kind: AiKind; requestKey: string; conversationId?: string | undefined;
  /** What the member asked, as stored in their history. */
  question: string;
  /** Text the server writes above the model's answer (published figures, journal basis). */
  preface?: string | undefined;
  sources: string[];
  build(history: { role: 'user' | 'assistant'; content: string }[]): AiRequest;
}

export class AiService {
  private readonly limiter: WriteLimiter;
  constructor(private readonly db: Db, readonly provider: AiProvider | null, private readonly config: Config, private readonly now: () => Date, private readonly log: FastifyBaseLogger) {
    this.limiter = new WriteLimiter(config.AI_REQUESTS_PER_MINUTE, 60_000, now);
  }

  private day() { return this.now().toISOString().slice(0, 10); }
  limitFor(user: AuthUser) { return can(user, 'premium_ai') ? this.config.AI_PREMIUM_DAILY_LIMIT : this.config.AI_FREE_DAILY_LIMIT; }

  async status(user: AuthUser) {
    const premium = can(user, 'premium_ai');
    const limit = this.limitFor(user);
    const used = Number((await this.db.query<{ c: string }>('select count(*) as c from ai_usage where user_id = $1 and day = $2', [user.id, this.day()])).rows[0]!.c);
    return {
      configured: this.provider !== null, premium, limit, used, remaining: Math.max(0, limit - used),
      resetsAt: new Date(new Date(`${this.day()}T00:00:00Z`).getTime() + 86_400_000).toISOString(),
      capabilities: { chart: premium, journal: premium }, maxImageMb: this.config.AI_IMAGE_MAX_MB, retentionDays: this.config.AI_RETENTION_DAYS,
    };
  }

  // ---------------------------------------------------------------- history (always scoped to the owner)
  private async purgeExpired() {
    const cutoff = new Date(this.now().getTime() - this.config.AI_RETENTION_DAYS * 86_400_000);
    await this.db.query('delete from ai_conversations where updated_at < $1', [cutoff]);
  }
  async conversations(userId: string) {
    await this.purgeExpired();
    return (await this.db.query<ConversationRow>('select * from ai_conversations where user_id = $1 order by updated_at desc limit 50', [userId])).rows;
  }
  async conversation(userId: string, id: string) {
    await this.purgeExpired();
    const c = (await this.db.query<ConversationRow>('select * from ai_conversations where id = $1 and user_id = $2', [id, userId])).rows[0];
    if (!c) throw notFound('Conversation not found');
    const messages = (await this.db.query<MessageRow>('select * from ai_messages where conversation_id = $1 order by position', [id])).rows;
    return { conversation: c, messages };
  }
  async remove(userId: string, id?: string) {
    const r = await this.db.query(`delete from ai_conversations where user_id = $1${id ? ' and id = $2' : ''}`, id ? [userId, id] : [userId]);
    if (id && !r.rowCount) throw notFound('Conversation not found');
  }

  // ---------------------------------------------------------------- quota
  /** Claims one of today's numbered slots. Two requests can never claim the same one (unique constraint). */
  private async reserve(user: AuthUser, kind: AiKind, requestKey: string): Promise<string> {
    const day = this.day();
    // A reservation left behind by a crash must not cost the member a question.
    await this.db.query("delete from ai_usage where user_id = $1 and status = 'reserved' and created_at < $2",
      [user.id, new Date(this.now().getTime() - this.config.AI_TIMEOUT_MS * 2)]);
    const limit = this.limitFor(user);
    for (let slot = 1; slot <= limit; slot++) {
      const taken = await this.db.query('select 1 as x from ai_usage where user_id = $1 and day = $2 and slot = $3', [user.id, day, slot]);
      if (taken.rows.length) continue;
      const id = randomUUID();
      try {
        await this.db.query('insert into ai_usage (id, user_id, day, slot, kind, status, request_key, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8)',
          [id, user.id, day, slot, kind, 'reserved', requestKey, this.now()]);
        return id;
      } catch (err) {
        if ((err as { code?: string }).code !== '23505') throw err;
        const same = await this.db.query('select 1 as x from ai_usage where user_id = $1 and request_key = $2', [user.id, requestKey]);
        if (same.rows.length) throw new AppError(409, 'AI_IN_PROGRESS', 'That request is already being answered.');
      }
    }
    throw new AppError(429, 'AI_LIMIT_REACHED', can(user, 'premium_ai')
      ? 'You have used all of today’s 4HUB AI requests. Your allowance resets at 00:00 UTC.'
      : 'You have used today’s free 4HUB AI questions. Upgrade for a higher allowance, or come back after 00:00 UTC.');
  }

  // ---------------------------------------------------------------- one request
  /** A stored reply for a retried submission, so a double click neither calls the model nor costs twice. */
  private async replay(userId: string, requestKey: string) {
    const u = (await this.db.query<{ status: string; message_id: string | null }>('select status, message_id from ai_usage where user_id = $1 and request_key = $2', [userId, requestKey])).rows[0];
    if (!u) return null;
    const m = u.message_id ? (await this.db.query<MessageRow>('select * from ai_messages where id = $1', [u.message_id])).rows[0] : undefined;
    if (!m) throw new AppError(409, 'AI_IN_PROGRESS', u.status === 'reserved' ? 'That request is already being answered.' : 'That request was already answered.');
    return { conversationId: m.conversation_id, message: messageView(m) };
  }

  async run(input: RunInput) {
    const { user } = input;
    if (!this.provider) throw new AppError(503, 'AI_NOT_CONFIGURED', '4HUB AI is not switched on for this site yet.');
    const earlier = await this.replay(user.id, input.requestKey);
    if (earlier) return earlier;
    const existing = input.conversationId ? await this.conversation(user.id, input.conversationId) : undefined;
    const wait = this.limiter.take(user.id);
    if (wait) throw new AppError(429, 'RATE_LIMITED', `Please wait ${wait} seconds before asking again.`);
    const usageId = await this.reserve(user, input.kind, input.requestKey);
    try {
      const history = (existing?.messages ?? []).slice(-8).map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
      const reply = await this.provider.complete(input.build(history));
      const text = reply.text.replaceAll(DISCLAIMER, '').trim();
      const content = [input.preface, input.preface ? `4HUB AI explanation\n\n${text}` : text, reply.truncated ? '(This answer was cut off at the length limit.)' : '']
        .filter(Boolean).join('\n\n');
      return await this.save(input, existing, usageId, content, { model: this.provider.model, input: reply.inputTokens, output: reply.outputTokens });
    } catch (err) {
      // Nothing was delivered, so nothing is charged.
      await this.db.query("delete from ai_usage where id = $1 and status = 'reserved'", [usageId]);
      if (!(err instanceof AiProviderError)) throw err;
      this.log.warn({ reason: err.reason, providerStatus: err.status }, 'AI request failed');
      const [status, code, message] = FAILURES[err.reason];
      throw new AppError(status, code, message);
    }
  }

  private async save(input: RunInput, existing: { conversation: ConversationRow; messages: MessageRow[] } | undefined, usageId: string, content: string, meta: { model: string; input: number; output: number }) {
    const at = this.now();
    const conversationId = existing?.conversation.id ?? randomUUID();
    const position = existing?.messages.length ?? 0;
    const message: MessageRow = { id: randomUUID(), conversation_id: conversationId, position: position + 1, role: 'assistant', kind: input.kind, content, sources: JSON.stringify(input.sources), created_at: at };
    await withTransaction(this.db, async (tx) => {
      if (existing) await tx.query('update ai_conversations set updated_at = $2 where id = $1', [conversationId, at]);
      else await tx.query('insert into ai_conversations (id, user_id, title, created_at, updated_at) values ($1,$2,$3,$4,$4)', [conversationId, input.user.id, input.question.slice(0, 80), at]);
      const insert = 'insert into ai_messages (id, conversation_id, position, role, kind, content, sources, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8)';
      await tx.query(insert, [randomUUID(), conversationId, position, 'user', input.kind, input.question, '[]', at]);
      await tx.query(insert, [message.id, conversationId, message.position, 'assistant', input.kind, content, message.sources, at]);
      await tx.query("update ai_usage set status = 'completed', message_id = $2, model = $3, input_tokens = $4, output_tokens = $5 where id = $1",
        [usageId, message.id, meta.model, meta.input, meta.output]);
    });
    return { conversationId, message: messageView(message) };
  }
}
