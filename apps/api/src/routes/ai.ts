import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { can } from '../auth/access.js';
import { audit } from '../billing/repo.js';
import { requireAuth, requireCapability, requireRole } from '../plugins/auth.js';
import { AppError, badRequest, notFound } from '../errors.js';
import { parse } from '../lib/validate.js';
import { sniffImage } from '../storage/index.js';
import { getSignal } from '../signals/repo.js';
import { canViewFull } from '../signals/serialize.js';
import { journalContext, recentSignalContext, signalContext } from '../ai/context.js';
import { insertKnowledge, listKnowledge, loadCorpus, mentionsGoldenBull, referenceBlock, retrieve, sourcesOf, updateKnowledge, type KnowledgeRow } from '../ai/knowledge.js';
import { DISCLAIMER, escapeData, systemPrompt } from '../ai/prompts.js';
import { messageView, type ConversationRow } from '../ai/service.js';

const id = z.string().uuid();
const toId = (v: unknown, what: string) => { const r = id.safeParse(v); if (!r.success) throw notFound(`${what} not found`); return r.data; };
const chatSchema = z.strictObject({ message: z.string().trim().min(2).max(2000), requestKey: id, conversationId: id.optional() });
const explainSchema = z.strictObject({ requestKey: id });
const journalSchema = z.strictObject({ question: z.string().trim().min(2).max(1000), requestKey: id, days: z.number().int().min(1).max(365).default(30) });
const chartSchema = z.strictObject({
  requestKey: id,
  instrument: z.string().trim().max(20).regex(/^[A-Za-z0-9./_-]*$/, 'Use letters and numbers, for example XAUUSD').default(''),
  timeframe: z.enum(['', 'M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1', 'MN']).default(''),
  session: z.enum(['', 'Asian', 'London', 'New York']).default(''),
  notes: z.string().trim().max(500).default(''),
});
const view = (c: ConversationRow) => ({ id: c.id, title: c.title, updatedAt: c.updated_at });

/** Member endpoints. Every one needs a session; data is always scoped to it. */
export const aiRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  const ai = app.ai;
  app.addHook('preHandler', requireAuth);
  app.addHook('onSend', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store'); });

  app.get('/status', async (req) => ai.status(req.user!));
  app.get('/conversations', async (req) => ({ conversations: (await ai.conversations(req.user!.id)).map(view) }));
  app.get('/conversations/:id', async (req) => {
    const r = await ai.conversation(req.user!.id, toId((req.params as { id: string }).id, 'Conversation'));
    return { conversation: view(r.conversation), messages: r.messages.map(messageView) };
  });
  app.delete('/conversations', async (req, reply) => { await ai.remove(req.user!.id); return reply.code(204).send(); });
  app.delete('/conversations/:id', async (req, reply) => {
    await ai.remove(req.user!.id, toId((req.params as { id: string }).id, 'Conversation'));
    return reply.code(204).send();
  });

  app.post('/chat', async (req) => {
    const b = parse(chatSchema, req.body);
    const user = req.user!;
    const corpus = await loadCorpus(db, can(user, 'premium_ai'));
    // With no Golden Bull material available to this member there is nothing to ground an answer in: say so, without a model call or a charge.
    if (mentionsGoldenBull(b.message) && !corpus.some((c) => c.category === 'golden_bull')) {
      return {
        conversationId: b.conversationId ?? null,
        message: { id: b.requestKey, role: 'assistant', kind: 'chat', createdAt: app.now(), sources: [], disclaimer: DISCLAIMER,
          content: 'I don’t have any Golden Bull Strategy material available for your account, so I can’t explain its rules without guessing. This did not use your allowance.' },
      };
    }
    const chunks = retrieve(corpus, b.message);
    const signals = await recentSignalContext(db, user, b.message);
    return ai.run({
      user, kind: 'chat', requestKey: b.requestKey, conversationId: b.conversationId, question: b.message, sources: sourcesOf(chunks),
      build: (history) => ({
        system: systemPrompt('chat'),
        messages: [...history, { role: 'user', content: `${referenceBlock(chunks)}\n\n${signals}\n\nMember's question: ${b.message}` }],
      }),
    });
  });

  // Signal id comes from the URL and the record from the database; the client sends nothing about the signal itself.
  app.post('/signals/:id/explain', async (req) => {
    const b = parse(explainSchema, req.body);
    const s = await getSignal(db, toId((req.params as { id: string }).id, 'Signal'));
    if (!s) throw notFound('Signal not found');
    if (!canViewFull(s, req.user)) throw new AppError(403, 'PREMIUM_REQUIRED', 'This is a premium signal. Upgrade to access it.');
    const { published, record } = await signalContext(db, s);
    const chunks = retrieve(await loadCorpus(db, can(req.user, 'premium_ai')), `Golden Bull ${s.asset} entry stop loss take profit risk ${s.analysis ?? ''}`);
    return ai.run({
      user: req.user!, kind: 'signal', requestKey: b.requestKey, question: `Explain the ${s.asset} ${s.direction} signal (${s.timeframe})`,
      preface: published, sources: sourcesOf(chunks),
      build: () => ({ system: systemPrompt('signal'), messages: [{ role: 'user', content: `${referenceBlock(chunks)}\n\n${record}\n\nExplain this signal.` }] }),
    });
  });

  app.post('/journal', { preHandler: requireCapability('premium_ai') }, async (req) => {
    const b = parse(journalSchema, req.body);
    const ctx = await journalContext(db, req.user!.id, b.days, app.now());
    if (!ctx) {
      return { conversationId: null, message: { id: b.requestKey, role: 'assistant', kind: 'journal', createdAt: app.now(), sources: [], disclaimer: DISCLAIMER,
        content: `There are no journal entries, closed trades or active goals from the last ${b.days} days to review yet. Add a few journal entries first. This did not use your allowance.` } };
    }
    return ai.run({
      user: req.user!, kind: 'journal', requestKey: b.requestKey, question: b.question, preface: ctx.basis, sources: [],
      build: () => ({ system: systemPrompt('journal'), messages: [{ role: 'user', content: `${ctx.record}\n\nMember's question: ${b.question}` }] }),
    });
  });

  // The screenshot is held in memory for this one request and is never written to disk or the database.
  app.post('/chart', { preHandler: requireCapability('premium_ai') }, async (req) => {
    if (!req.isMultipart()) throw badRequest('Attach a chart screenshot.');
    const max = app.config.AI_IMAGE_MAX_MB * 1024 * 1024;
    const fields: Record<string, string> = {};
    let image: Buffer | undefined;
    for await (const part of req.parts({ limits: { files: 1, fileSize: max } })) {
      if (part.type === 'file') {
        const buf = await part.toBuffer(); // throws 413 over the limit
        image = buf;
      } else fields[part.fieldname] = String(part.value);
    }
    const b = parse(chartSchema, fields);
    if (!image?.length) throw badRequest('Attach a chart screenshot.');
    const mediaType = sniffImage(image);
    if (!mediaType) throw badRequest('Only PNG, JPEG or WebP images are allowed');

    const notes = [b.instrument && `Instrument: ${b.instrument.toUpperCase()}`, b.timeframe && `Timeframe: ${b.timeframe}`, b.session && `Session: ${b.session}`, b.notes && `Notes: ${b.notes}`].filter(Boolean).join('\n');
    const chunks = retrieve(await loadCorpus(db, true), `Golden Bull market structure support resistance trend confirmation ${notes}`, 6);
    const data = image.toString('base64');
    return app.ai.run({
      user: req.user!, kind: 'chart', requestKey: b.requestKey, sources: sourcesOf(chunks),
      question: `Chart analysis${b.instrument ? `: ${b.instrument.toUpperCase()}` : ''} ${b.timeframe}`.trim() + ' (screenshot not stored)',
      build: () => ({ system: systemPrompt('chart'), messages: [{ role: 'user', content: [
        { type: 'image', mediaType, data },
        { type: 'text', text: `${referenceBlock(chunks)}\n\nMember-provided context (not verified):\n${escapeData(notes || 'None.')}` },
      ] }] }),
    });
  });
};

// ---------------------------------------------------------------- administrators: approved knowledge
const knowledgeSchema = z.strictObject({
  title: z.string().trim().min(3).max(150),
  body: z.string().trim().min(20).max(60_000),
  category: z.enum(['golden_bull', 'education']),
  access: z.enum(['free', 'premium']),
  status: z.enum(['draft', 'published']),
});
const docView = (k: KnowledgeRow) => ({ id: k.id, title: k.title, body: k.body, category: k.category, access: k.access, status: k.status, updatedAt: k.updated_at });

export const adminAiRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.addHook('preHandler', requireRole('admin'));
  const log = (actorId: string, action: string, entityId: string, data: object) => audit(db, { actorId, action, entityType: 'ai_knowledge', entityId, data });

  app.get('/ai/knowledge', async () => ({ documents: (await listKnowledge(db)).map(docView) }));
  app.post('/ai/knowledge', { bodyLimit: 400_000 }, async (req, reply) => {
    const b = parse(knowledgeSchema, req.body);
    const row = await insertKnowledge(db, { ...b, createdBy: req.user!.id });
    await log(req.user!.id, 'ai_knowledge.created', row.id, { title: row.title, access: row.access, status: row.status });
    return reply.code(201).send({ document: docView(row) });
  });
  app.patch('/ai/knowledge/:id', { bodyLimit: 400_000 }, async (req) => {
    const docId = toId((req.params as { id: string }).id, 'Document');
    const b = parse(knowledgeSchema.partial().refine((x) => Object.keys(x).length > 0, 'Nothing to change'), req.body);
    const row = await updateKnowledge(db, docId, b);
    if (!row) throw notFound('Document not found');
    await log(req.user!.id, 'ai_knowledge.updated', docId, { fields: Object.keys(b), status: row.status });
    return { document: docView(row) };
  });
  app.delete('/ai/knowledge/:id', async (req, reply) => {
    const docId = toId((req.params as { id: string }).id, 'Document');
    if (!(await db.query('delete from ai_knowledge where id = $1', [docId])).rowCount) throw notFound('Document not found');
    await log(req.user!.id, 'ai_knowledge.deleted', docId, {});
    return reply.code(204).send();
  });
};
