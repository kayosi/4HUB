import { randomInt, randomUUID } from 'node:crypto';

/** Server-side grading. Pure functions; the browser only ever receives `publicQuestion()`. */
export const QUESTION_TYPES = ['single', 'multiple', 'truefalse', 'short', 'matching'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export interface Option { id: string; text: string; correct?: boolean; match?: string }
export interface Question {
  id: string; type: QuestionType; prompt: string; explanation: string; topic: string; points: number; partialCredit: boolean;
  options: Option[]; accepted: string[];
}
/** A question as frozen into one attempt: `matches` is the shuffled right-hand column of a matching question. */
export type SnapshotQuestion = Question & { matches?: string[] };
export type Answer = string | string[] | Record<string, string>;

export interface QuestionInput {
  id?: string; type: QuestionType; prompt: string; explanation: string; topic: string; points: number; partialCredit: boolean;
  options: { text: string; correct?: boolean; match?: string }[]; accepted: string[];
}

/** Option and question ids are always made here, so an id never hints at which answer is right. */
export const buildQuestion = (q: QuestionInput): Question => ({
  ...q, id: q.id ?? randomUUID(), options: q.options.map((o) => ({ ...o, id: randomUUID().slice(0, 8) })),
});

export function questionProblem(q: QuestionInput): string | null {
  const right = q.options.filter((o) => o.correct).length;
  if (q.type === 'short') return q.accepted.length ? null : 'Add at least one accepted answer';
  if (q.options.length < 2) return 'Add at least two options';
  if (q.type === 'matching') return q.options.every((o) => o.match) && new Set(q.options.map((o) => o.match)).size === q.options.length ? null : 'Give every item its own matching answer';
  if (q.type === 'multiple') return right >= 1 ? null : 'Mark at least one correct option';
  if (q.type === 'truefalse' && q.options.length !== 2) return 'True or false takes exactly two options';
  return right === 1 ? null : 'Mark exactly one correct option';
}

export function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}

export function snapshotQuestions(bank: Question[], o: { shuffleQuestions: boolean; shuffleOptions: boolean; questionCount: number | null }): SnapshotQuestion[] {
  // A limited count is always a random selection from the bank; order is restored unless shuffling is on.
  const picked = o.questionCount && o.questionCount < bank.length ? shuffle(bank).slice(0, o.questionCount) : bank;
  const ordered = o.shuffleQuestions ? shuffle(picked) : bank.filter((q) => picked.includes(q));
  return ordered.map((q) => ({
    ...q, options: o.shuffleOptions ? shuffle(q.options) : q.options,
    ...(q.type === 'matching' ? { matches: shuffle(q.options.map((x) => x.match!)) } : {}),
  }));
}

/** Whitelist: no correct flags, matching pairs, accepted answers or explanations. */
export const publicQuestion = (q: SnapshotQuestion) => ({
  id: q.id, type: q.type, prompt: q.prompt, points: q.points,
  options: q.type === 'short' ? [] : q.options.map((o) => ({ id: o.id, text: o.text })),
  ...(q.type === 'matching' ? { matches: q.matches } : {}),
});

const norm = (s: string) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

/** Fraction of this question earned, as [numerator, denominator]. Wrong shapes and unknown ids earn nothing. */
function fraction(q: Question, a: Answer | undefined): [number, number] {
  if (q.type === 'short') return [typeof a === 'string' && q.accepted.some((x) => norm(x) === norm(a)) ? 1 : 0, 1];
  if (q.type === 'matching') {
    const given = a && typeof a === 'object' && !Array.isArray(a) ? a : {};
    const hit = q.options.filter((o) => given[o.id] === o.match).length;
    return q.partialCredit ? [hit, q.options.length] : [hit === q.options.length ? 1 : 0, 1];
  }
  const chosen = new Set(Array.isArray(a) ? a : typeof a === 'string' ? [a] : []);
  const right = q.options.filter((o) => o.correct);
  if (q.type !== 'multiple') return [chosen.size === 1 && chosen.has(right[0]!.id) ? 1 : 0, 1];
  const hit = right.filter((o) => chosen.has(o.id)).length;
  const wrong = chosen.size - hit;
  if (q.partialCredit) return [Math.max(0, hit - wrong), right.length];
  return [hit === right.length && wrong === 0 ? 1 : 0, 1];
}

export interface Graded { scoreBp: number; passed: boolean; results: { id: string; correct: boolean; earned: number; points: number }[] }

/** Score = points earned / points available. Integer thousandths of a point, so a pass mark is never decided by float rounding. */
export function grade(questions: Question[], answers: Record<string, Answer>, passMark: number): Graded {
  let earned = 0; let total = 0;
  const results = questions.map((q) => {
    const [n, d] = fraction(q, answers[q.id]);
    const milli = Math.floor((q.points * 1000 * n) / d);
    earned += milli; total += q.points * 1000;
    return { id: q.id, correct: n === d, earned: milli / 1000, points: q.points };
  });
  return { scoreBp: total ? Math.floor((earned * 10_000) / total) : 0, passed: total > 0 && earned * 100 >= passMark * total, results };
}
