import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { SignalRef } from '../events.js';
import { requireRole } from '../plugins/auth.js';
import { AppError, badRequest, conflict, notFound } from '../errors.js';
import { parse } from '../lib/validate.js';
import { withTransaction } from '../db/index.js';
import { sniffImage } from '../storage/index.js';
import { MAX_IMAGES_PER_SIGNAL, type SignalRow } from '../signals/model.js';
import { addImage, addUpdate, deleteImage, getImage, getSignal, getSignalByPublishKey, insertSignal, listImages, updateSignal, updateSignalIf } from '../signals/repo.js';
import { closeSchema, correctOutcomeSchema, createSignalSchema, entryReachedSchema, idSchema, noteSchema, updateSignalSchema } from '../signals/schemas.js';
import { applyPatch, describe, describeClose, diff, levelProblem, resultLabel } from '../signals/history.js';
import { entryTimeProblem, outcomeProblem, sameOutcome, stampFor, type Outcome } from '../signals/lifecycle.js';
import { presentDetail } from '../signals/present.js';

const UPLOAD_BODY_LIMIT = 40 * 1024 * 1024;

/** A publish request is multipart (`data` = the signal as JSON, plus image files). A plain JSON body is still read, so it can be refused with a clear reason. */
async function readPublishRequest(req: FastifyRequest): Promise<{ body: unknown; files: Buffer[] }> {
  if (!req.isMultipart()) return { body: req.body, files: [] };
  let body: unknown;
  const files: Buffer[] = [];
  for await (const part of req.parts()) {
    if (part.type === 'file') {
      const buf = await part.toBuffer(); // throws 413 when over the size limit
      if (buf.length > 0) files.push(buf);
    } else if (part.fieldname === 'data') {
      try { body = JSON.parse(String(part.value)); } catch { throw badRequest('The "data" field must be valid JSON'); }
    }
  }
  return { body, files };
}

const adminSignalRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.addHook('preHandler', requireRole('admin'));

  async function load(id: unknown): Promise<SignalRow> {
    const r = idSchema.safeParse(id);
    const s = r.success ? await getSignal(db, r.data) : undefined;
    if (!s) throw notFound('Signal not found');
    return s;
  }
  /** The facts about a signal that listeners may use (the public ones; see notifications/templates.ts). */
  const ref = (s: SignalRow, actorId: string): SignalRef => ({ signalId: s.id, asset: s.asset, direction: s.direction, timeframe: s.timeframe, visibility: s.visibility, actorId });
  const ensureActive = (s: SignalRow) => {
    if (s.status === 'closed') throw conflict('This signal is closed and can no longer be changed');
  };
  const problem = (msg: string | null) => {
    if (msg) throw new AppError(400, 'BAD_REQUEST', msg, { levels: msg });
  };

  // Publish: ONE multipart request carries the signal (JSON in the `data` field) and its chart image(s); a signal cannot be published without an
  // image. Everything is validated before anything is stored, and the signal, its first history entry and its images are written atomically.
  // (Signals have no draft state, so there is no "unpublished without image" form to fall back to. Older signals can still gain images through
  // POST /:id/images below.)
  app.post('/', { bodyLimit: UPLOAD_BODY_LIMIT }, async (req, reply) => {
    const { body, files } = await readPublishRequest(req);
    const b = parse(createSignalSchema, body);
    const replay = async () => {
      const done = b.publishKey ? await getSignalByPublishKey(db, b.publishKey, req.user!.id) : undefined;
      return done ? presentDetail(db, done, req.user, { countView: false }) : undefined;
    };
    const earlier = await replay();
    if (earlier) return reply.code(200).send(earlier); // already published: a retry creates nothing and notifies nobody
    problem(levelProblem({ direction: b.direction, entry: b.entry, stopLoss: b.stopLoss, tps: [b.takeProfit1, b.takeProfit2, b.takeProfit3] }, true));
    if (files.length === 0) throw new AppError(400, 'IMAGE_REQUIRED', 'Add a chart image before publishing this signal', { image: 'A chart image is required to publish a signal' });
    if (files.length > MAX_IMAGES_PER_SIGNAL) throw badRequest(`A signal can have at most ${MAX_IMAGES_PER_SIGNAL} images`);
    const typed = files.map((buf) => ({ buf, type: sniffImage(buf) }));
    if (typed.some((f) => !f.type)) throw new AppError(400, 'BAD_REQUEST', 'Only PNG, JPEG or WebP images are allowed', { image: 'Only PNG, JPEG or WebP images are allowed' });

    const keys: string[] = [];
    let row: SignalRow;
    try {
      for (const f of typed) keys.push(await app.storage.put(f.buf));
      row = await withTransaction(db, async (tx) => {
        const s = await insertSignal(tx, {
          ...b, takeProfit2: b.takeProfit2 ?? null, takeProfit3: b.takeProfit3 ?? null, createdBy: req.user!.id,
        });
        for (const [i, f] of typed.entries()) await addImage(tx, { signalId: s.id, storageKey: keys[i]!, contentType: f.type!, size: f.buf.length, position: i });
        await addUpdate(tx, { signalId: s.id, authorId: req.user!.id, kind: 'created', message: `${s.asset} ${s.direction === 'buy' ? 'Buy' : 'Sell'} published` });
        return s;
      });
    } catch (err) {
      for (const k of keys) await app.storage.remove(k); // nothing is left behind by a failed publish
      // Two identical requests at once: the unique key lets one through; the other is answered with that signal.
      const won = (err as { code?: string }).code === '23505' ? await replay() : undefined;
      if (won) return reply.code(200).send(won);
      throw err;
    }
    await app.events.emit('signal.published', ref(row, req.user!.id));
    return reply.code(201).send(await presentDetail(db, row, req.user, { countView: false }));
  });

  // Edit / move SL / adjust targets. Every real change is written to the audit history.
  app.patch('/:id', async (req) => {
    const before = await load((req.params as { id: string }).id);
    ensureActive(before);
    const { note, ...patch } = parse(updateSignalSchema, req.body);
    const { changes, columns } = diff(before, patch);
    const merged = applyPatch(before, columns);
    problem(levelProblem({ direction: merged.direction, entry: merged.entry, stopLoss: merged.stop_loss, tps: [merged.take_profit_1, merged.take_profit_2, merged.take_profit_3] }, false));
    if (Object.keys(columns).length === 0 && !note) throw badRequest('Nothing changed');

    const { row, updateId, kind, message } = await withTransaction(db, async (tx) => {
      const updated = Object.keys(columns).length ? (await updateSignal(tx, before.id, columns))! : before;
      const auto = Object.keys(changes).length ? describe(changes, updated.entry) : { kind: 'note' as const, message: '' };
      const text = note || auto.message;
      const id = await addUpdate(tx, { signalId: before.id, authorId: req.user!.id, kind: auto.kind, message: text, changes });
      return { row: updated, updateId: id, kind: auto.kind, message: text };
    });
    await app.events.emit('signal.updated', { ...ref(row, req.user!.id), updateId, kind, message });
    return presentDetail(db, row, req.user, { countView: false });
  });

  // Free-text update with no field changes, e.g. "Price approaching TP1".
  app.post('/:id/updates', async (req, reply) => {
    const s = await load((req.params as { id: string }).id);
    ensureActive(s);
    const { message } = parse(noteSchema, req.body);
    const updateId = await withTransaction(db, async (tx) => {
      const id = await addUpdate(tx, { signalId: s.id, authorId: req.user!.id, kind: 'note', message });
      await updateSignal(tx, s.id, {});
      return id;
    });
    await app.events.emit('signal.updated', { ...ref(s, req.user!.id), updateId, kind: 'note', message });
    return reply.code(201).send(await presentDetail(db, (await load(s.id)), req.user, { countView: false }));
  });

  /** An outcome that is invalid for this signal is the administrator's mistake to fix, with the reason spelled out. */
  const outcomeCheck = (s: SignalRow, o: Outcome) => {
    const msg = outcomeProblem(s, o, app.now());
    if (msg) throw new AppError(400, 'BAD_REQUEST', msg, { outcome: msg });
  };
  /** A repeated close is answered with the signal as it is; a DIFFERENT outcome is refused, because changing an outcome is a correction. */
  const replayOrConflict = async (s: SignalRow, want: Outcome, user: Parameters<typeof presentDetail>[2]) => {
    if (s.status === 'closed' && sameOutcome(s, want)) return presentDetail(db, s, user, { countView: false });
    throw conflict('This signal is already closed with a different outcome. Use "Correct outcome" to change it; the correction is recorded publicly.');
  };

  // Close with an outcome. Safe to repeat: the same outcome again returns the signal unchanged (no second audit entry or notification).
  app.post('/:id/close', async (req) => {
    const s = await load((req.params as { id: string }).id);
    const b = parse(closeSchema, req.body);
    const want: Outcome = { result: b.result, tpLevel: b.tpLevel ?? null, pips: b.pips ?? null, resultAt: b.resultAt ?? null };
    if (s.status === 'closed') return replayOrConflict(s, want, req.user);
    outcomeCheck(s, want);
    const row = await withTransaction(db, async (tx) => {
      // The status guard makes simultaneous closes safe: exactly one of them changes the row.
      const closed = await updateSignalIf(tx, s.id, { status: 'closed', result: want.result, tpLevel: want.tpLevel, pips: want.pips, resultAt: want.resultAt, closedAt: stampFor(s, app.now()) }, { status: 'active' });
      if (!closed) return undefined;
      await addUpdate(tx, {
        signalId: s.id, authorId: req.user!.id, kind: 'closed',
        message: b.note ? `${describeClose(b.result, b.tpLevel, b.pips)}. ${b.note}` : describeClose(b.result, b.tpLevel, b.pips),
        changes: { result: { from: null, to: b.result } },
      });
      return closed;
    });
    if (!row) return replayOrConflict(await load(s.id), want, req.user);
    await app.events.emit('signal.closed', { ...ref(row, req.user!.id), result: b.result });
    return presentDetail(db, row, req.user, { countView: false });
  });

  // Record that the entry price was reached. Safe to repeat (the first recording stands).
  app.post('/:id/entry-reached', async (req) => {
    const s = await load((req.params as { id: string }).id);
    const { at } = parse(entryReachedSchema, req.body ?? {});
    if (s.status === 'closed') throw conflict('This signal is closed, so the entry can no longer be recorded');
    if (s.entry_reached_at) return presentDetail(db, s, req.user, { countView: false });
    const when = at ?? stampFor(s, app.now());
    const msg = entryTimeProblem(s, when, app.now());
    if (msg) throw new AppError(400, 'BAD_REQUEST', msg, { at: msg });
    const row = await withTransaction(db, async (tx) => {
      const r = await updateSignalIf(tx, s.id, { entryReachedAt: when }, { status: 'active', entryNotReached: true });
      if (!r) return undefined;
      await addUpdate(tx, { signalId: s.id, authorId: req.user!.id, kind: 'entry_reached', message: 'Entry reached', changes: { entryReachedAt: { from: null, to: when.toISOString() } } });
      return r;
    });
    if (!row) {
      const now = await load(s.id); // lost a race: whoever got there first has recorded it, or the signal was closed meanwhile
      if (now.status === 'closed') throw conflict('This signal is closed, so the entry can no longer be recorded');
      return presentDetail(db, now, req.user, { countView: false });
    }
    return presentDetail(db, row, req.user, { countView: false });
  });

  // Correct a recorded outcome. Needs a reason; the before/after goes into the audit history, which is visible to members.
  app.post('/:id/correct-outcome', async (req) => {
    const s = await load((req.params as { id: string }).id);
    const b = parse(correctOutcomeSchema, req.body);
    if (s.status !== 'closed') throw conflict('Only a closed signal can have its outcome corrected. Close it first.');
    const want: Outcome = { result: b.result, tpLevel: b.tpLevel ?? null, pips: b.pips ?? null, resultAt: b.resultAt ?? null };
    if (sameOutcome(s, want)) return presentDetail(db, s, req.user, { countView: false }); // nothing to correct (also a harmless repeat)
    outcomeCheck(s, want);
    const row = await withTransaction(db, async (tx) => {
      // Applies only if the outcome is still the one we read: a repeated or simultaneous identical correction cannot be recorded twice.
      const r = await updateSignalIf(tx, s.id, { result: want.result, tpLevel: want.tpLevel, pips: want.pips, resultAt: want.resultAt ?? s.result_at }, { status: 'closed', expect: { result: s.result, tpLevel: s.tp_level, pips: s.pips } });
      if (!r) return undefined;
      await addUpdate(tx, {
        signalId: s.id, authorId: req.user!.id, kind: 'outcome_corrected',
        message: `Outcome corrected from ${resultLabel(s.result!, s.tp_level)} to ${resultLabel(want.result, want.tpLevel)}. Reason: ${b.reason}`,
        changes: { result: { from: s.result, to: want.result }, tpLevel: { from: s.tp_level, to: want.tpLevel }, pips: { from: s.pips, to: want.pips } },
      });
      return r;
    });
    if (!row) return presentDetail(db, await load(s.id), req.user, { countView: false }); // someone else changed it first; show what stands now
    return presentDetail(db, row, req.user, { countView: false });
  });

  // Upload one or more chart screenshots (multipart). Type is verified from file contents.
  app.post('/:id/images', { bodyLimit: UPLOAD_BODY_LIMIT }, async (req, reply) => {
    const s = await load((req.params as { id: string }).id);
    if (!req.isMultipart()) throw badRequest('Send images as multipart/form-data');
    const existing = (await listImages(db, s.id)).length;
    const saved: { key: string; imageId: string }[] = [];
    let position = existing;
    try {
      for await (const part of req.files()) {
        if (existing + saved.length >= MAX_IMAGES_PER_SIGNAL) throw badRequest(`A signal can have at most ${MAX_IMAGES_PER_SIGNAL} images`);
        const buf = await part.toBuffer(); // throws 413 when over the size limit
        const type = sniffImage(buf);
        if (!type) throw badRequest('Only PNG, JPEG or WebP images are allowed');
        const key = await app.storage.put(buf);
        const row = await addImage(db, { signalId: s.id, storageKey: key, contentType: type, size: buf.length, position: position++ }).catch(async (e) => {
          await app.storage.remove(key);
          throw e;
        });
        saved.push({ key, imageId: row.id });
      }
    } catch (err) {
      // A failed batch is all-or-nothing: remove files and rows already written for it.
      for (const { key, imageId } of saved) {
        await app.storage.remove(key);
        await deleteImage(db, imageId);
      }
      throw err;
    }
    if (saved.length === 0) throw badRequest('No image received');
    await updateSignal(db, s.id, {});
    return reply.code(201).send(await presentDetail(db, await load(s.id), req.user, { countView: false }));
  });

  app.delete('/:id/images/:imageId', async (req, reply) => {
    const s = await load((req.params as { id: string }).id);
    const iid = idSchema.safeParse((req.params as { imageId: string }).imageId);
    const img = iid.success ? await getImage(db, s.id, iid.data) : undefined;
    if (!img) throw notFound('Image not found');
    // A published signal keeps at least one chart image. (Signals that never had one stay readable; to swap a picture, add the new one first.)
    if ((await listImages(db, s.id)).length <= 1) throw new AppError(409, 'IMAGE_REQUIRED', 'A signal needs at least one chart image. Add the replacement first, then remove this one.', { image: 'The last chart image cannot be removed' });
    await deleteImage(db, img.id);
    await app.storage.remove(img.storage_key);
    return reply.code(204).send();
  });
};

export default adminSignalRoutes;
