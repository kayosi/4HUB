import { useMeta } from '../lib/useMeta';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { buildQuery } from '../lib/signals';
import { fmtDate } from '../lib/billing';
import {
  fmtMonth, fmtPercent, fmtR, OUTCOME_LABEL, OUTCOME_ORDER, outcomeTone, periodRange,
  type Counts, type Group, type LedgerPage, type LedgerRow, type Methodology, type Outcome, type Period, type Report,
} from '../lib/performance';
import { Badge, Button, Card, Spinner } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';

const PAGE = 10;
const PERIODS: { id: Period; label: string }[] = [
  { id: 'all', label: 'All time' }, { id: '30d', label: 'Last 30 days' }, { id: '90d', label: 'Last 90 days' }, { id: '12m', label: 'Last 12 months' }, { id: 'custom', label: 'Custom dates' },
];

/** The same box in every state, so a missing win rate is explained rather than silently absent. */
function WinRate({ c, min }: { c: Counts; min: number }) {
  if (c.scored === 0) return <p>No completed signals in this selection yet, so there is no win rate to show.</p>;
  if (!c.sufficient) {
    return (
      <p role="status">
        Not enough completed signals to show a win rate yet: {c.scored} of the {min} needed. A handful of trades says very little, so only the counts below are shown.
      </p>
    );
  }
  return (
    <div>
      <p className="perf-figure" aria-label={`Win rate ${fmtPercent(c.winRate!)}`}>{fmtPercent(c.winRate!)}</p>
      <p className="muted small">{c.win} {c.win === 1 ? 'win' : 'wins'} out of {c.scored} scored signals (wins + losses + breakevens). Open, cancelled, expired and no-outcome signals are not included.</p>
    </div>
  );
}

/** Every outcome at the same size and weight: nothing is tucked away, and losses sit right next to wins. */
function OutcomeStrip({ c }: { c: Counts }) {
  const total = c.eligible || 1;
  return (
    <div className="stack">
      <div className="outcome-bar" role="img" aria-label={OUTCOME_ORDER.map((o) => `${OUTCOME_LABEL[o]} ${c[o]}`).join(', ')}>
        {OUTCOME_ORDER.filter((o) => c[o] > 0).map((o) => <span key={o} className={`seg seg-${o}`} style={{ width: `${(c[o] / total) * 100}%` }} />)}
      </div>
      <ul className="outcome-legend" aria-label="Outcomes">
        {OUTCOME_ORDER.map((o) => (
          <li key={o}><span className={`dot seg-${o}`} aria-hidden="true" /><span className="outcome-count">{c[o]}</span><span className="muted"> {OUTCOME_LABEL[o]}</span></li>
        ))}
      </ul>
    </div>
  );
}

function Breakdown({ title, groups, label, min }: { title: string; groups: Group[]; label: (k: string) => string; min: number }) {
  if (groups.length === 0) return null;
  return (
    <Card title={title}>
      <div className="table-scroll">
        <table className="perf-table">
          <caption className="sr-only">{title}</caption>
          <thead><tr><th scope="col">{title.replace('By ', '')}</th><th scope="col">Published</th><th scope="col">Wins</th><th scope="col">Losses</th><th scope="col">Breakeven</th><th scope="col">Open</th><th scope="col">Win rate</th></tr></thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.key}>
                <th scope="row">{label(g.key)}</th><td>{g.eligible}</td><td>{g.win}</td><td>{g.loss}</td><td>{g.breakeven}</td><td>{g.open}</td>
                <td>{g.winRate === null ? '—' : g.sufficient ? fmtPercent(g.winRate) : <span className="muted" title={`Fewer than ${min} scored signals`}>n/a ({g.scored})</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">A win rate is shown only from {min} scored signals; below that the group has too few results to mean anything. Every group's published count includes signals that are still open.</p>
    </Card>
  );
}

function LedgerItem({ r }: { r: LedgerRow }) {
  const when = r.resultAt ?? r.closedAt ?? r.createdAt;
  return (
    <li className="ledger-item">
      <div className="ledger-main">
        <strong><Link to={`/signals/${r.id}`}>{r.asset}</Link></strong>
        <Badge>{r.direction === 'buy' ? 'Buy' : 'Sell'}</Badge><Badge>{r.timeframe}</Badge>
        {r.visibility === 'premium' && <span className="badge badge-premium">Premium</span>}
        <span className={`badge ${outcomeTone(r.outcome)}`}>{OUTCOME_LABEL[r.outcome]}</span>
        {r.corrected && <Badge>Outcome corrected</Badge>}
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Published {fmtDate(r.createdAt)}{r.outcome !== 'open' ? ` · ${r.outcome === 'cancelled' || r.outcome === 'expired' ? OUTCOME_LABEL[r.outcome] : 'Closed'} ${fmtDate(when)}` : ''}
        {!r.locked && r.realizedR != null ? ` · ${fmtR(r.realizedR)}` : ''}{!r.locked && r.pips != null ? ` · ${r.pips > 0 ? '+' : ''}${r.pips} recorded pips` : ''}
        {r.locked && r.visibility === 'premium' ? ' · Details are for premium members' : ''}
      </p>
    </li>
  );
}

function Ledger({ query }: { query: Record<string, string | undefined> }) {
  const [outcome, setOutcome] = useState<Outcome | ''>('');
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [more, setMore] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloads, setReloads] = useState(0);
  const key = JSON.stringify([query, outcome, reloads]);

  useEffect(() => {
    let live = true;
    api<LedgerPage>(`/performance/signals${buildQuery({ ...query, outcome: outcome || undefined, limit: PAGE, offset: 0 })}`)
      .then((r) => { if (live) { setRows(r.signals); setTotal(r.total); setMore(r.hasMore); setState('ready'); } })
      .catch(() => { if (live) setState('error'); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const r = await api<LedgerPage>(`/performance/signals${buildQuery({ ...query, outcome: outcome || undefined, limit: PAGE, offset: rows.length })}`);
      setRows((cur) => [...cur, ...r.signals]); setMore(r.hasMore); setTotal(r.total);
    } catch { setState('error'); } finally { setLoadingMore(false); }
  };

  return (
    <Card title="Every signal and how it ended">
      <div className="stack">
        <div className="field" style={{ maxWidth: 260 }}>
          <label htmlFor="ledger-outcome">Show</label>
          <select id="ledger-outcome" className="input" value={outcome} onChange={(e) => { setState('loading'); setOutcome(e.target.value as Outcome | ''); }}>
            <option value="">All outcomes</option>
            {OUTCOME_ORDER.map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}
          </select>
        </div>
        {state === 'loading' && <Spinner label="Loading signals" />}
        {state === 'error' && <ErrorState message="We could not load the signal list." onRetry={() => { setState('loading'); setReloads((n) => n + 1); }} />}
        {state === 'ready' && rows.length === 0 && <EmptyState title="No signals match" message="Try a different outcome or selection." />}
        {state === 'ready' && rows.length > 0 && (
          <>
            <p className="muted small" role="status">Showing {rows.length} of {total}</p>
            <ul className="ledger" aria-label="Signals">{rows.map((r) => <LedgerItem key={r.id} r={r} />)}</ul>
            {more && <div><Button variant="secondary" loading={loadingMore} onClick={loadMore}>Load more</Button></div>}
          </>
        )}
      </div>
    </Card>
  );
}

function MethodologyCard({ m }: { m: Methodology }) {
  return (
    <Card title="How these numbers are worked out">
      <div className="stack" id="methodology">
        <p>{m.summary}</p>
        <div><h3>Which signals are counted</h3><p>{m.eligible}</p><p>{m.period}</p></div>
        <div><h3>Outcomes</h3>
          <dl className="definitions">{m.outcomes.map((o) => <div key={o.key}><dt>{o.label}</dt><dd>{o.definition}</dd></div>)}</dl></div>
        <div><h3>Win rate</h3><p><strong>{m.winRate.formula}</strong></p><p>{m.winRate.definition}</p></div>
        <div><h3>Planned reward-to-risk</h3><p>{m.plannedRiskReward.definition}</p></div>
        <div><h3>Result in R</h3><p>{m.realizedR.definition}</p><ul>{m.realizedR.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></div>
        <div><h3>What is not calculated, and why</h3><ul>{m.notCalculated.map((a) => <li key={a}>{a}</li>)}</ul></div>
        <div><h3>Limitations</h3><ul>{m.limitations.map((a) => <li key={a}>{a}</li>)}</ul></div>
        <p className="muted small">Methodology version {m.version}.</p>
      </div>
    </Card>
  );
}

/** Public track record. Counts every published signal, shows losses as plainly as wins, and withholds a win rate until there is a real sample. */
export default function Performance() {
  useMeta('Track record', 'Recorded outcomes of published 4Hub signals and how they are counted.');
  const [period, setPeriod] = useState<Period>('all');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [asset, setAsset] = useState('');
  const [direction, setDirection] = useState('');
  const [visibility, setVisibility] = useState('');
  const range = periodRange(period, custom);
  const filters = { from: range.from, to: range.to, asset: asset || undefined, direction: direction || undefined, visibility: visibility || undefined };
  const badRange = period === 'custom' && !!custom.from && !!custom.to && custom.from > custom.to;
  const q = buildQuery(filters);
  const res = useAsync(() => (badRange ? Promise.reject(new Error('The start date must not be after the end date')) : api<Report>(`/performance${q}`)), `${q}|${badRange}`);
  const reset = () => { setPeriod('all'); setCustom({ from: '', to: '' }); setAsset(''); setDirection(''); setVisibility(''); };
  const filtered = period !== 'all' || !!asset || !!direction || !!visibility;

  return (
    <div className="container page stack" style={{ maxWidth: 980 }}>
      <div className="page-head">
        <h1>Track record</h1>
        <p className="muted">Every signal 4Hub Trading Lab publishes is counted here: wins, losses and the ones still open. Results are recorded by 4Hub Trading Lab staff and have not been independently audited.</p>
      </div>
      <p className="risk-banner" role="note"><strong>Risk warning.</strong> {res.status === 'ready' ? res.data.methodology.disclaimer : 'Past performance does not guarantee future results. Trading involves a substantial risk of loss.'}</p>

      <Card title="Choose what to look at">
        <div className="form-grid">
          <div className="field"><label htmlFor="pf-period">Period</label>
            <select id="pf-period" className="input" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>{PERIODS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></div>
          {period === 'custom' && (<>
            <div className="field"><label htmlFor="pf-from">From</label><input id="pf-from" className="input" type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></div>
            <div className="field"><label htmlFor="pf-to">To (included)</label><input id="pf-to" className="input" type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></div>
          </>)}
          <div className="field"><label htmlFor="pf-asset">Instrument</label>
            <select id="pf-asset" className="input" value={asset} onChange={(e) => setAsset(e.target.value)}>
              <option value="">All instruments</option>{res.status === 'ready' && res.data.assets.map((a) => <option key={a} value={a}>{a}</option>)}
            </select></div>
          <div className="field"><label htmlFor="pf-dir">Direction</label>
            <select id="pf-dir" className="input" value={direction} onChange={(e) => setDirection(e.target.value)}><option value="">Buy and sell</option><option value="buy">Buy</option><option value="sell">Sell</option></select></div>
          <div className="field"><label htmlFor="pf-vis">Access</label>
            <select id="pf-vis" className="input" value={visibility} onChange={(e) => setVisibility(e.target.value)}><option value="">Free and premium</option><option value="free">Free</option><option value="premium">Premium</option></select></div>
        </div>
        {badRange && <p className="field-error" role="alert">The start date must not be after the end date.</p>}
        {filtered && <div style={{ marginTop: 12 }}><Button small variant="ghost" onClick={reset}>Clear filters</Button></div>}
      </Card>

      {res.status === 'loading' && <Spinner label="Loading the track record" />}
      {res.status === 'error' && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {res.status === 'ready' && res.data.summary.eligible === 0 && (
        <Card><EmptyState title={filtered ? 'No signals in this selection' : 'No signals published yet'} message={filtered ? 'Try a wider period or clear the filters.' : 'The track record fills in as signals are published and closed. Nothing is shown until there is real data.'} /></Card>
      )}
      {res.status === 'ready' && res.data.summary.eligible > 0 && (() => {
        const { summary: s, methodology: m } = res.data;
        return (
          <>
            <Card title="Summary">
              <div className="stack">
                <dl className="perf-totals">
                  <div><dt>Signals published</dt><dd>{s.eligible}</dd></div>
                  <div><dt>Completed</dt><dd>{s.completed}</dd></div>
                  <div><dt>Still open</dt><dd>{s.open}</dd></div>
                  <div><dt>Cancelled or expired</dt><dd>{s.cancelled + s.expired}</dd></div>
                </dl>
                <OutcomeStrip c={s} />
                <div><h3>Win rate</h3><WinRate c={s} min={m.minScored} /></div>
                <div className="perf-r">
                  <div><h3>Planned reward-to-risk</h3>
                    <p>{s.plannedRR.value === null ? 'Not available' : `${s.plannedRR.value.toFixed(2)} : 1`}</p>
                    <p className="muted small">The average at publication across {s.plannedRR.n} signals, including open ones. It is what was planned, not what was achieved.</p></div>
                  <div><h3>Average result in R</h3>
                    {s.realizedR.n < m.minScored
                      ? <p role="status">Not enough closed signals with a stated result yet ({s.realizedR.n} of the {m.minScored} needed).</p>
                      : <p>{fmtR(s.realizedR.value!)}</p>}
                    <p className="muted small">Based on {s.realizedR.n} closed signals{s.realizedR.unavailable > 0 ? `; ${s.realizedR.unavailable} could not be stated and are left out` : ''}. It assumes exits at the exact recorded prices, so real results would differ. <a href="#methodology">How this works</a></p></div>
                </div>
                {s.unscored > 0 && <p className="muted small">{s.unscored} closed {s.unscored === 1 ? 'signal has' : 'signals have'} no outcome recorded, so {s.unscored === 1 ? 'it is' : 'they are'} shown separately and not counted as wins or losses.</p>}
                {s.corrected > 0 && <p className="muted small">{s.corrected} {s.corrected === 1 ? 'outcome was' : 'outcomes were'} corrected after being recorded. Corrections are marked on each signal.</p>}
                {s.inconsistent > 0 && <p className="muted small">{s.inconsistent} older {s.inconsistent === 1 ? 'record has' : 'records have'} recorded pips that do not match {s.inconsistent === 1 ? 'its' : 'their'} result; the result as recorded is used.</p>}
              </div>
            </Card>
            <Breakdown title="By instrument" groups={res.data.byAsset} label={(k) => k} min={m.minScored} />
            <Breakdown title="By direction" groups={res.data.byDirection} label={(k) => (k === 'buy' ? 'Buy' : 'Sell')} min={m.minScored} />
            <Breakdown title="By access" groups={res.data.byVisibility} label={(k) => (k === 'premium' ? 'Premium' : 'Free')} min={m.minScored} />
            <Breakdown title="By month published" groups={res.data.byMonth} label={fmtMonth} min={m.minScored} />
            <Ledger query={filters} />
            <MethodologyCard m={m} />
            <p className="risk-banner" role="note"><strong>Risk warning.</strong> {m.disclaimer}</p>
          </>
        );
      })()}
    </div>
  );
}
