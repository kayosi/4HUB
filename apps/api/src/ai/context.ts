import type { Db } from '../db/index.js';
import type { AuthUser } from '../auth/access.js';
import type { SignalRow } from '../signals/model.js';
import { canViewFull } from '../signals/serialize.js';
import { listSignals, listUpdates } from '../signals/repo.js';
import { netOf, summarize } from '../journal/metrics.js';
import { listClosedTrades, listGoals, pageEntries } from '../journal/repo.js';
import { escapeData } from './prompts.js';

type Q = Pick<Db, 'query'>;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const targets = (s: SignalRow) => [s.take_profit_1, s.take_profit_2, s.take_profit_3].filter((v): v is number => v !== null);

export function riskReward(s: SignalRow): string[] {
  const risk = Math.abs(s.entry - s.stop_loss);
  return risk > 0 ? targets(s).map((tp, i) => `TP${i + 1} about 1:${(Math.abs(tp - s.entry) / risk).toFixed(2)}`) : [];
}

/**
 * For a signal the caller has ALREADY been authorized to view. `published` is shown to the member as written by the server, so the
 * author's figures and words are never restated (or invented) by the model.
 */
export async function signalContext(db: Q, s: SignalRow): Promise<{ published: string; record: string }> {
  const levels = [`Entry: ${s.entry}`, `Stop loss: ${s.stop_loss}`, ...targets(s).map((t, i) => `Take profit ${i + 1}: ${t}`)];
  const rr = riskReward(s);
  const rationale = s.analysis?.trim();
  const published = [
    `Published signal: ${s.asset} ${s.direction.toUpperCase()} (${s.timeframe}), status ${s.status}`,
    ...levels.map((l) => `- ${l}`),
    ...(rr.length ? [`- Risk to reward (calculated by 4HUB from these levels): ${rr.join(', ')}`] : []),
    '',
    rationale ? `Author's own analysis:\n${rationale}` : 'The author did not provide a rationale for these levels.',
  ].join('\n');
  const updates = (await listUpdates(db, s.id)).slice(-10).map((u) => u.message).filter(Boolean);
  const record = `<record>\n${escapeData([published, `Risk level: ${s.risk_level}`, ...(updates.length ? ['Later updates:', ...updates.map((u) => `- ${clip(String(u), 300)}`)] : [])].join('\n'))}\n</record>`;
  return { published, record };
}

/** Recent signals relevant to a chat question, limited to what this member may see (locked ones contribute only their public facts). */
export async function recentSignalContext(db: Q, user: AuthUser, question: string): Promise<string> {
  if (!/\bsignals?\b/i.test(question)) return '';
  const rows = await listSignals(db, {} as Parameters<typeof listSignals>[1], 20, 0);
  const q = question.toLowerCase();
  const named = rows.filter((s) => q.includes(s.asset.toLowerCase()));
  const lines: string[] = [];
  for (const s of (named.length ? named : rows).slice(0, 2)) {
    lines.push(canViewFull(s, user)
      ? (await signalContext(db, s)).record
      : `<record>\n${escapeData(`${s.asset} ${s.direction} (${s.timeframe}): premium signal. The member does not have access to its levels or analysis.`)}\n</record>`);
  }
  return lines.length ? `Latest published signals:\n${lines.join('\n')}` : '';
}

/** Only the signed-in member's records: `userId` always comes from the session. Text is trimmed to limit what leaves 4HUB. */
export async function journalContext(db: Q, userId: string, days: number, now: Date): Promise<{ basis: string; record: string } | null> {
  const from = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const trades = await listClosedTrades(db, userId, { from, to: now.toISOString().slice(0, 10) });
  const { rows: entries } = await pageEntries(db, userId, {}, 30, 0);
  const recent = entries.filter((e) => new Date(e.created_at) >= new Date(`${from}T00:00:00Z`));
  const goals = await listGoals(db, userId, 'active', 10);
  if (!trades.length && !recent.length && !goals.length) return null;

  const fields = ['title', 'strategy', 'reason', 'emotion_before', 'emotion_after', 'went_well', 'went_wrong', 'lessons', 'improve', 'notes'] as const;
  const lines = [
    `Window: last ${days} days (UTC).`,
    'BROKER-IMPORTED TRADE FACTS (figures computed by 4HUB, amounts in minor currency units):',
    trades.length ? JSON.stringify(summarize(trades as never), (k, v) => (k === 'activity' ? undefined : v)) : 'None recorded.',
    ...trades.slice(-20).map((t) => `${t.symbol} ${t.direction}, net ${netOf(t as never)} ${t.currency}`),
    "MEMBER'S OWN WRITTEN NOTES:",
    ...(recent.length ? recent.map((e) => {
      const row = e as unknown as Record<string, unknown>;
      return `- [${e.kind}] ${fields.filter((f) => row[f]).map((f) => `${f}: ${clip(String(row[f]), 300)}`).join('; ')}`;
    }) : ['None in this window.']),
    'ACTIVE GOALS (self-reported progress):',
    ...(goals.length ? goals.map((g) => `- ${clip(g.title, 120)}: ${g.current_value}${g.target_value ? ` of ${g.target_value}` : ''} ${g.unit}`) : ['None.']),
  ];
  return {
    basis: `Based on your last ${days} days: ${recent.length} journal ${recent.length === 1 ? 'entry' : 'entries'}, ${trades.length} closed ${trades.length === 1 ? 'trade' : 'trades'} and ${goals.length} active ${goals.length === 1 ? 'goal' : 'goals'}.`,
    record: `<record>\n${escapeData(clip(lines.join('\n'), 20_000))}\n</record>`,
  };
}
