import { randomUUID } from 'node:crypto';
import type { Db } from '../db/index.js';
import { escapeData } from './prompts.js';

type Q = Pick<Db, 'query'>;
export interface KnowledgeRow {
  id: string; title: string; body: string; category: 'golden_bull' | 'education'; access: 'free' | 'premium';
  status: 'draft' | 'published'; created_at: Date; updated_at: Date;
}
export interface Chunk { title: string; category: 'golden_bull' | 'education' | 'resource'; text: string }

const CHUNK = 1500;
/** Splits on blank lines, keeping each heading with the text under it, up to about CHUNK characters. */
export function chunk(body: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (const para of body.split(/\n\s*\n/)) {
    for (let i = 0; i < para.length; i += CHUNK) {
      const p = para.slice(i, i + CHUNK).trim();
      if (!p) continue;
      if (cur && (cur.length + p.length > CHUNK || /^#{1,4}\s/.test(p))) { out.push(cur); cur = ''; }
      cur = cur ? `${cur}\n\n${p}` : p;
    }
  }
  if (cur) out.push(cur);
  return out;
}

const STOP = new Set('the and for with that this what how why when are was you your can should does about explain from into have before analyse analyze please'.split(' '));
const words = (s: string) => (s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !STOP.has(w));

export const mentionsGoldenBull = (q: string) => /golden[\s-]*bull/i.test(q);

/**
 * Keyword retrieval over approved material only. Premium documents are excluded in SQL for members without access, so they can never
 * reach the model. Published Resources contribute their title and description only: video contents are not transcribed.
 */
export async function loadCorpus(db: Q, premium: boolean): Promise<Chunk[]> {
  const docs = (await db.query<KnowledgeRow>(
    `select * from ai_knowledge where status = 'published'${premium ? '' : " and access = 'free'"} order by created_at, id limit 200`)).rows;
  const videos = (await db.query<{ title: string; description: string | null }>(
    "select title, description from resources where status = 'published' order by sort_order, created_at limit 200")).rows;
  return [
    ...docs.flatMap((d) => chunk(d.body).map((text) => ({ title: d.title, category: d.category, text }))),
    ...videos.map((v) => ({ title: v.title, category: 'resource' as const, text: `Video lesson. ${v.description ?? 'No description.'}` })),
  ];
}

export function retrieve(corpus: Chunk[], query: string, limit = 5): Chunk[] {
  const goldenBull = mentionsGoldenBull(query);
  const terms = [...new Set(words(query))];
  return corpus
    .map((c, i) => {
      const title = new Set(words(c.title)), body = new Set(words(c.text));
      let score = terms.reduce((n, t) => n + (title.has(t) ? 3 : 0) + (body.has(t) ? 1 : 0), 0);
      if (goldenBull && c.category === 'golden_bull') score += 5;
      return { c, i, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.c);
}

export const referenceBlock = (chunks: Chunk[]) => chunks.length
  ? chunks.map((c) => `<reference category="${c.category}" title="${escapeData(c.title).replace(/"/g, "'")}">\n${escapeData(c.text)}\n</reference>`).join('\n')
  : 'No 4HUB reference material matched this request.';

export const sourcesOf = (chunks: Chunk[]) => [...new Set(chunks.map((c) => c.title))];

// ---------------------------------------------------------------- administration
export async function listKnowledge(db: Q): Promise<KnowledgeRow[]> {
  return (await db.query<KnowledgeRow>('select * from ai_knowledge order by created_at desc, id limit 200')).rows;
}
export async function insertKnowledge(db: Q, a: Pick<KnowledgeRow, 'title' | 'body' | 'category' | 'access' | 'status'> & { createdBy: string }): Promise<KnowledgeRow> {
  return (await db.query<KnowledgeRow>('insert into ai_knowledge (id, title, body, category, access, status, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning *',
    [randomUUID(), a.title, a.body, a.category, a.access, a.status, a.createdBy])).rows[0]!;
}
export async function updateKnowledge(db: Q, id: string, patch: Partial<Pick<KnowledgeRow, 'title' | 'body' | 'category' | 'access' | 'status'>>): Promise<KnowledgeRow | undefined> {
  const sets: string[] = []; const p: unknown[] = [];
  for (const col of ['title', 'body', 'category', 'access', 'status'] as const) if (patch[col] !== undefined) { p.push(patch[col]); sets.push(`${col} = $${p.length}`); }
  p.push(id);
  return (await db.query<KnowledgeRow>(`update ai_knowledge set ${sets.join(', ')}, updated_at = now() where id = $${p.length} returning *`, p)).rows[0];
}
