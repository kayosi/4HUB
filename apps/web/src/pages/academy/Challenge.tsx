import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { money, STATE_LABEL, when } from '../../lib/academy';
import { Alert, Badge, Button, Field, PasswordField, Spinner } from '../../components/ui';
import { ErrorState } from '../../components/ui/states';

interface Metrics {
  startingBalanceMinor: number; balanceMinor: number; equityMinor: number; realizedMinor: number; floatingMinor: number; targetMinor: number;
  dailyLimitMinor: number; overallLimitMinor: number; riskLimitMinor: number; todayLossMinor: number; worstDailyLossMinor: number; drawdownMinor: number;
  tradingDays: number; minTradingDays: number; trades: number; tradesWithStop: number;
}
interface Violation { id: string; rule: string; occurredAt: string; observed: string; allowed: string; explanation: string; status: string }
interface Page {
  unlocked: boolean; connectionAvailable?: boolean; methodology?: string[]; startBlock?: string | null; rules?: { currency: string };
  challenge: null | { number: number; status: string; reviewRequired: boolean; login: string; server: string; connected: boolean; lastSyncAt: string | null; lastSyncStatus: string | null; metrics: Metrics | null };
  violations?: Violation[]; history?: { id: string; number: number; status: string; startedAt: string }[];
}

function Connect({ reconnect, onDone }: { reconnect: boolean; onDone: () => void }) {
  const [v, setV] = useState({ login: '', server: '', investorPassword: '', consent: false });
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setProblem(undefined);
    try { await api('/academy/challenge/connect', { method: 'POST', body: v }); setV((p) => ({ ...p, investorPassword: '' })); onDone(); }
    catch (err) { setProblem(err instanceof ApiError && err.details ? Object.values(err.details).join(' ') : (err as Error).message); }
    setBusy(false);
  };
  return (
    <form className="card stack" onSubmit={submit} aria-label="Connect MT5 demo account">
      <h2>{reconnect ? 'Reconnect your account' : 'Connect your MT5 demo account'}</h2>
      <Alert kind="info">Enter your investor (read-only) password only. Never enter your main MT5 password. 4HUB reads your balance, equity, open positions and trade history to grade the challenge. It cannot place, change or close trades, or move money.</Alert>
      <Field label="MT5 demo account number" name="login" inputMode="numeric" value={v.login} onChange={(e) => setV({ ...v, login: e.target.value })} required />
      <Field label="MT5 server" name="server" value={v.server} onChange={(e) => setV({ ...v, server: e.target.value })} required />
      <PasswordField label="Investor password (read-only)" name="investorPassword" autoComplete="off" value={v.investorPassword} onChange={(e) => setV({ ...v, investorPassword: e.target.value })} required />
      <label className="choice"><input type="checkbox" checked={v.consent} onChange={(e) => setV({ ...v, consent: e.target.checked })} /> I agree that 4HUB may read this demo account and store the investor password, encrypted, until the challenge ends or I disconnect.</label>
      {problem && <Alert>{problem}</Alert>}
      <div><Button type="submit" loading={busy} disabled={!v.consent}>Verify and {reconnect ? 'reconnect' : 'start'}</Button></div>
    </form>
  );
}

const Stat = ({ label, value, note }: { label: string; value: string; note?: string }) => (
  <div className="card stat"><span className="muted small">{label}</span><strong>{value}</strong>{note && <span className="muted small">{note}</span>}</div>
);

interface JournalRow {
  id: string; symbol: string; direction: string; volume: number; openedAt: string; closedAt: string | null; entryPrice: number; exitPrice: number | null;
  stopLoss: number | null; takeProfit: number | null; netMinor: number | null; commissionMinor: number; swapMinor: number; currency: string; flags: string[]; positionId: string;
  note: null | { id: string; strategy: string; reason: string; marketConditions: string; emotionBefore: string | null; followedPlan: boolean | null; lessons: string; notes: string };
}
interface Journal { trades: JournalRow[]; summary: null | { count: number; winners: number; losers: number; netMinor: number; currency: string; journalled: number; violations: number; strategies: Record<string, number> } }
const EMOTIONS = ['calm', 'confident', 'neutral', 'excited', 'anxious', 'frustrated', 'fearful'];

function Note({ trade, onSaved }: { trade: JournalRow; onSaved: () => void }) {
  const n = trade.note;
  const [v, setV] = useState({ strategy: n?.strategy ?? '', reason: n?.reason ?? '', marketConditions: n?.marketConditions ?? '', emotionBefore: n?.emotionBefore ?? '', followedPlan: n?.followedPlan === null || !n ? '' : String(n.followedPlan), lessons: n?.lessons ?? '', notes: n?.notes ?? '' });
  const [problem, setProblem] = useState<string>();
  const save = async (e: FormEvent) => {
    e.preventDefault(); setProblem(undefined);
    const body = { ...v, emotionBefore: v.emotionBefore || null, followedPlan: v.followedPlan === '' ? null : v.followedPlan === 'true' };
    try {
      await (n ? api(`/journal/entries/${n.id}`, { method: 'PATCH', body }) : api('/journal/entries', { method: 'POST', body: { kind: 'trade', tradeId: trade.id, ...body } }));
      onSaved();
    } catch (err) { setProblem((err as Error).message); }
  };
  const text = (key: 'strategy' | 'reason' | 'marketConditions' | 'lessons' | 'notes', label: string) => (
    <label className="field">{label}<textarea className="input" rows={key === 'strategy' ? 1 : 2} maxLength={key === 'strategy' ? 120 : 2000} value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} /></label>
  );
  return (
    <form className="stack" onSubmit={save} aria-label={`Notes for ${trade.symbol} ${trade.positionId}`}>
      {text('reason', 'Why did you enter?')}{text('strategy', 'Strategy or setup')}{text('marketConditions', 'Market conditions')}
      <label className="field">How did you feel?<select className="input" value={v.emotionBefore} onChange={(e) => setV({ ...v, emotionBefore: e.target.value })}><option value="">Not recorded</option>{EMOTIONS.map((x) => <option key={x}>{x}</option>)}</select></label>
      <label className="field">Did you follow your plan?<select className="input" value={v.followedPlan} onChange={(e) => setV({ ...v, followedPlan: e.target.value })}><option value="">Not recorded</option><option value="true">Yes</option><option value="false">No</option></select></label>
      {text('lessons', 'Lessons learned')}{text('notes', 'Other notes')}
      {problem && <Alert>{problem}</Alert>}
      <div><Button type="submit" small>Save notes</Button></div>
    </form>
  );
}

function TradeJournal({ version }: { version: number }) {
  const [saved, setSaved] = useState(0);
  const data = useAsync(() => api<Journal>('/academy/challenge/journal'), `${version}:${saved}`);
  if (data.status !== 'ready') return data.status === 'error' ? <ErrorState message={data.error.message} onRetry={data.reload} /> : <Spinner label="Loading journal" />;
  const { trades, summary } = data.data;
  return (
    <section className="stack" aria-label="Trade journal">
      <h2>Trade journal</h2>
      {!summary || !trades.length ? <p className="muted">Trades appear here automatically after your account is synchronised.</p> : (
        <p className="muted">{summary.count} trades, {summary.winners} winning, {summary.losers} losing, net {money(summary.netMinor, summary.currency)}. {summary.journalled} of {summary.count} journalled. Confirmed rule violations: {summary.violations}.
          {Object.keys(summary.strategies).length ? ` Strategies: ${Object.entries(summary.strategies).map(([k, c]) => `${k} (${c})`).join(', ')}.` : ''}</p>
      )}
      {trades.map((t) => (
        <details key={t.id} className="card">
          <summary>{t.symbol} {t.direction} {t.volume} lots, {when(t.openedAt)}: {t.netMinor === null ? 'open' : money(t.netMinor, t.currency)} {t.flags.length > 0 && <Badge>Rule flag</Badge>} {t.note && <Badge accent>Journalled</Badge>}</summary>
          <p className="muted small">Entry {t.entryPrice}, exit {t.exitPrice ?? 'open'}, stop {t.stopLoss ?? 'none'}, target {t.takeProfit ?? 'none'}. Commission {money(t.commissionMinor, t.currency)}, swap {money(t.swapMinor, t.currency)}. Closed {t.closedAt ? when(t.closedAt) : 'not yet'}{t.closedAt ? `, held ${Math.round((Date.parse(t.closedAt) - Date.parse(t.openedAt)) / 60_000)} minutes` : ''}. These facts come from MT5 and cannot be edited.</p>
          <Note trade={t} onSaved={() => setSaved((s) => s + 1)} />
        </details>
      ))}
    </section>
  );
}

export default function ChallengePage() {
  const [version, setVersion] = useState(0);
  const data = useAsync(() => api<Page>('/academy/challenge'), String(version));
  const [problem, setProblem] = useState<string>();
  const reload = () => setVersion((v) => v + 1);
  if (data.status === 'loading') return <Spinner label="Loading the challenge" />;
  if (data.status === 'error') return <ErrorState message={data.error.message} onRetry={data.reload} />;
  const d = data.data;
  if (!d.unlocked) return <div className="stack"><div className="page-head"><h1>Demo Challenge</h1></div><div className="card stack"><h2>Locked</h2><p>Pass your final examination to unlock.</p><p><Link to="/academy/exam">Open the Final Exam</Link></p></div></div>;
  const c = d.challenge; const m = c?.metrics; const cur = d.rules!.currency; const show = (v: number) => money(v, cur);
  const call = (path: string, method: string) => { setProblem(undefined); api(path, { method }).then(reload, (e: Error) => { setProblem(e.message); reload(); }); };
  const reconnect = c?.status === 'in_progress' && !c.connected;
  return (
    <div className="stack">
      <div className="page-head"><h1>Demo Challenge</h1><Badge accent={c?.status === 'passed'}>{c ? STATE_LABEL[c.status] : 'Not started'}</Badge></div>
      <details className="card" open={!c}><summary><strong>Rules and how they are measured</strong></summary><ul>{d.methodology!.map((r) => <li key={r}>{r}</li>)}</ul></details>
      {c?.reviewRequired && <Alert kind="info">Some data needs an administrator to check it before a result can be given. This is not a failure.</Alert>}
      {c?.lastSyncStatus === 'error' && <Alert>The last synchronisation failed. Your challenge status has not changed.</Alert>}
      {problem && <Alert>{problem}</Alert>}
      {c && (
        <>
          <p className="muted">Attempt {c.number}, account {c.login} on {c.server}. Last synchronised: {when(c.lastSyncAt)}.</p>
          {c.status === 'in_progress' && c.connected && <div className="row"><Button onClick={() => call('/academy/challenge/sync', 'POST')}>Synchronise now</Button><Button variant="secondary" onClick={() => call('/academy/challenge/credential', 'DELETE')}>Disconnect and delete password</Button></div>}
          {m && (
            <>
              <section className="card stack" aria-label="Progress">
                <p>Profit target: {show(Math.max(0, m.realizedMinor))} of {show(m.targetMinor)} closed profit</p>
                <progress max={m.targetMinor} value={Math.max(0, m.realizedMinor)} aria-label="Profit target progress" />
                <p>Trading days: {m.tradingDays} of {m.minTradingDays} ({Math.max(0, m.minTradingDays - m.tradingDays)} remaining)</p>
                <progress max={m.minTradingDays} value={m.tradingDays} aria-label="Trading days" />
              </section>
              <div className="grid grid-3">
                <Stat label="Starting balance" value={show(m.startingBalanceMinor)} />
                <Stat label="Balance" value={show(m.balanceMinor)} note="Closed trades" />
                <Stat label="Equity" value={show(m.equityMinor)} note="Including open trades" />
                <Stat label="Realised profit or loss" value={show(m.realizedMinor)} />
                <Stat label="Floating profit or loss" value={show(m.floatingMinor)} />
                <Stat label="Loss today" value={show(m.todayLossMinor)} note={`Limit ${show(m.dailyLimitMinor)}; worst day ${show(m.worstDailyLossMinor)}`} />
                <Stat label="Overall drawdown" value={show(m.drawdownMinor)} note={`Limit ${show(m.overallLimitMinor)}`} />
                <Stat label="Trades" value={String(m.trades)} note={`Risk limit ${show(m.riskLimitMinor)} each`} />
                <Stat label="Trades with a stop loss" value={`${m.tradesWithStop} of ${m.trades}`} />
              </div>
            </>
          )}
          <section className="card" aria-label="Rule violations">
            <h2>Rule violations</h2>
            {!d.violations?.length ? <p className="muted">None recorded.</p> : <ul className="plain-list">{d.violations.map((v) => (
              <li key={v.id} className="review-row"><strong>{v.rule.replace(/_/g, ' ')}</strong> <Badge>{v.status === 'review' ? 'Needs review' : v.status}</Badge><br />{v.explanation}<br /><span className="muted small">{when(v.occurredAt)}. Observed {v.observed}, allowed {v.allowed}.</span></li>
            ))}</ul>}
          </section>
        </>
      )}
      {(!c || reconnect || (c.status === 'failed' && !d.startBlock)) && (d.connectionAvailable
        ? <Connect reconnect={!!reconnect} onDone={reload} />
        : <Alert kind="info">MT5 account connection is not available yet, so no challenge can start. Do not send your password to anyone.</Alert>)}
      {c?.status === 'failed' && d.startBlock && <Alert kind="info">{d.startBlock}</Alert>}
      {c && <TradeJournal version={version} />}
      {!!d.history?.length && <section className="card"><h2>Previous attempts</h2><ul className="plain-list">{d.history.map((h) => <li key={h.id}>Attempt {h.number}: {STATE_LABEL[h.status]} (started {when(h.startedAt)})</li>)}</ul></section>}
    </div>
  );
}
