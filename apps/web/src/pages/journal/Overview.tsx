import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { formatMoney } from '../../lib/billing';
import { KIND_LABEL, duration, percent, shortDate, shortDateTime, signedMoney, tone, type CurrencyMetrics, type Overview as OverviewData } from '../../lib/journal';
import { Badge, ButtonLink, Card, Field, Spinner } from '../../components/ui';
import { EmptyState, ErrorState } from '../../components/ui/states';
import { GoalBar } from './Goals';

function Stat({ label, value, sub, tint }: { label: string; value: string; sub?: string; tint?: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className={`stat-value ${tint ?? ''}`}>{value}</span>
      {sub && <span className="stat-sub muted small">{sub}</span>}
    </div>
  );
}

/** Net result per period as bars. The list underneath each bar is the text equivalent, for screen readers. */
function Activity({ m, by }: { m: CurrencyMetrics; by: string }) {
  const max = Math.max(1, ...m.activity.map((b) => Math.abs(b.netMinor)));
  return (
    <ol className="bars" aria-label={`Net result by ${by} in ${m.currency}`}>
      {m.activity.slice(-30).map((b) => (
        <li key={b.period} className="bar-col" title={`${b.period}: ${b.trades} trade${b.trades === 1 ? '' : 's'}, ${signedMoney(b.netMinor, m.currency)}`}>
          <span className={`bar ${tone(b.netMinor)}`} style={{ height: `${Math.max(4, (Math.abs(b.netMinor) / max) * 100)}%` }} aria-hidden="true" />
          <span className="sr-only">{b.period}: {b.trades} trade{b.trades === 1 ? '' : 's'}, {signedMoney(b.netMinor, m.currency)}</span>
          <span className="bar-label muted small" aria-hidden="true">{by === 'month' ? b.period.slice(2) : b.period.slice(5)}</span>
        </li>
      ))}
    </ol>
  );
}

function Metrics({ m, by }: { m: CurrencyMetrics; by: string }) {
  return (
    <Card title={`Performance (${m.currency})`}>
      <div className="stat-grid">
        <Stat label="Realized P&L" value={signedMoney(m.realizedMinor, m.currency)} tint={tone(m.realizedMinor)} sub="After commission, swap and fees" />
        <Stat label="Closed trades" value={String(m.trades)} sub={`${m.wins} won · ${m.losses} lost${m.breakeven ? ` · ${m.breakeven} break-even` : ''}`} />
        <Stat label="Win rate" value={percent(m.winRate)} sub={m.winRate === null ? 'Needs a winning or losing trade' : 'Wins ÷ (wins + losses)'} />
        <Stat label="Average win" value={m.averageWinMinor === null ? '—' : signedMoney(m.averageWinMinor, m.currency)} tint="pos" />
        <Stat label="Average loss" value={m.averageLossMinor === null ? '—' : signedMoney(m.averageLossMinor, m.currency)} tint="neg" />
        <Stat label="Profit factor" value={m.profitFactor === null ? '—' : String(m.profitFactor)} sub={m.profitFactor === null ? 'Needs both a win and a loss' : 'Winning ÷ losing results'} />
        <Stat label="Costs" value={formatMoney(Math.abs(m.costsMinor), m.currency)} sub="Commission, swap and fees" />
        <Stat label="Average duration" value={duration(m.averageDurationSeconds)} />
      </div>
      <h3 className="subhead">Activity by {by}</h3>
      <Activity m={m} by={by} />
    </Card>
  );
}

export default function Overview() {
  const [p, setP] = useSearchParams();
  const qs = new URLSearchParams();
  for (const k of ['from', 'to', 'accountId', 'by']) if (p.get(k)) qs.set(k, p.get(k)!);
  const key = qs.toString();
  const s = useAsync(() => api<OverviewData>(`/journal/overview${key ? `?${key}` : ''}`), key);
  const set = (k: string, v: string) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); setP(n, { replace: true }); };

  return (
    <div className="stack">
      <div className="row row-between">
        <form className="filter-bar" onSubmit={(e) => e.preventDefault()} aria-label="Filters">
          <Field label="From" type="date" value={p.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} />
          <Field label="To" type="date" value={p.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} />
          <div className="field">
            <label htmlFor="by">Group by</label>
            <select id="by" className="input" value={p.get('by') ?? 'day'} onChange={(e) => set('by', e.target.value)}>
              <option value="day">Day</option><option value="week">Week</option><option value="month">Month</option>
            </select>
          </div>
          {s.status === 'ready' && s.data.status.accounts.length > 0 && (
            <div className="field">
              <label htmlFor="acct">Account</label>
              <select id="acct" className="input" value={p.get('accountId') ?? ''} onChange={(e) => set('accountId', e.target.value)}>
                <option value="">All accounts</option>
                {s.data.status.accounts.map((a) => <option key={a.id} value={a.id}>{a.label || a.provider}</option>)}
              </select>
            </div>
          )}
        </form>
        <ButtonLink to="/journal/entries/new" variant="cta">Write Journal Entry</ButtonLink>
      </div>

      {s.status === 'loading' && <Spinner label="Loading your journal" />}
      {s.status === 'error' && <ErrorState message={s.error.message} onRetry={s.reload} />}
      {s.status === 'ready' && <Body d={s.data} />}
    </div>
  );
}

function Body({ d }: { d: OverviewData }) {
  const by = d.range.by;
  return (
    <>
      <Card title="Trade import">
        <p><Badge>{d.status.mt5.available ? 'MT5 available' : 'MT5 not connected'}</Badge></p>
        <p className="muted">{d.status.mt5.available ? 'Closed trades from your connected account appear here.' : d.status.mt5.reason}{' '}
          <Link to="/journal/accounts">Details</Link></p>
      </Card>

      {d.metrics.length === 0 ? (
        <Card><EmptyState title="No closed trades to show" message="Performance figures are calculated from trades imported from a connected trading account. None have been imported, so there is nothing to total. Your notes and goals below work on their own." /></Card>
      ) : d.metrics.map((m) => <Metrics key={m.currency} m={m} by={by} />)}

      <p className="muted small">
        Deposits, withdrawals, account balance and equity are not part of these figures and are not shown: they need a connected account. Open trades ({d.openTrades}) are not counted.
      </p>

      <div className="two-col">
        <Card title="Recent trades">
          {d.recentTrades.length === 0 ? <p className="muted">No trades yet.</p> : (
            <ul className="plain-list">
              {d.recentTrades.map((t) => (
                <li key={t.id} className="row row-between">
                  <span><strong>{t.symbol}</strong> <span className="muted small">{t.direction === 'buy' ? 'Buy' : 'Sell'} · {t.closedAt ? shortDateTime(t.closedAt) : 'open'}</span></span>
                  <span className={`stat-value-sm ${tone(t.netMinor)}`}>{t.netMinor === null ? 'Open' : signedMoney(t.netMinor, t.currency)}</span>
                </li>
              ))}
            </ul>
          )}
          <Link to="/journal/trades">All trades →</Link>
        </Card>

        <Card title="Goals">
          {d.goals.length === 0 ? <p className="muted">No active goals. Set one for how you want to trade, such as following your plan.</p> : (
            <ul className="plain-list">{d.goals.map((g) => <li key={g.id}><GoalBar goal={g} /></li>)}</ul>
          )}
          <Link to="/journal/goals">Manage goals →</Link>
        </Card>
      </div>

      <Card title="Recent notes">
        {d.recentEntries.length === 0 ? <p className="muted">You have not written anything yet. A short note after each session is enough to start.</p> : (
          <ul className="plain-list">
            {d.recentEntries.map((e) => (
              <li key={e.id}>
                <Link to={`/journal/entries/${e.id}`}><strong>{e.title || KIND_LABEL[e.kind]}</strong></Link>{' '}
                <span className="muted small">{KIND_LABEL[e.kind]} · {shortDate(e.createdAt)}</span>
                <p className="clamp muted" style={{ margin: 0 }}>{e.notes || e.lessons || e.reason}</p>
              </li>
            ))}
          </ul>
        )}
        <Link to="/journal/entries">All entries →</Link>
      </Card>

      <details className="method">
        <summary>How these figures are calculated</summary>
        <ul className="plain-list">
          {Object.entries(d.methodology).filter(([k]) => k !== 'version').map(([k, v]) => <li key={k}>{String(v)}</li>)}
        </ul>
      </details>
    </>
  );
}
