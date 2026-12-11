import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Button, Card, Spinner } from '../components/ui';
import { AccessDenied, EmptyState, ErrorState } from '../components/ui/states';
import { BarChart } from '../components/admin/charts';
import { formatMoney } from '../lib/billing';
import { bucketLabel, checkRange, pct, PRESETS, presetRange, type CommunityReport, type Definition, type MarketplaceReport, type RevenueReport, type SignalsReport, type UsersReport } from '../lib/analytics';
import { query } from '../lib/admin';

const TABS = [['users', 'Users'], ['revenue', 'Subscriptions and revenue'], ['signals', 'Signals'], ['marketplace', 'Marketplace'], ['community', 'Community']] as const;
type Tab = (typeof TABS)[number][0];
const COLORS = { accent: 'var(--accent)', positive: 'var(--positive)', negative: 'var(--negative)', muted: 'var(--muted)' };
const num = (n: number) => n.toLocaleString();

function Metric({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return <Card title={label}><div className="metric"><div className="stat">{value}</div>{hint && <span className="muted small">{hint}</span>}</div></Card>;
}
function Definitions({ items, note }: { items: Definition[]; note: string }) {
  return (
    <details className="card">
      <summary>How these numbers are calculated</summary>
      <p className="muted small">{note}</p>
      <dl className="definitions">{items.map((d) => <div key={d.key}><dt>{d.label}</dt><dd>{d.definition}</dd></div>)}</dl>
    </details>
  );
}
function Table({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty?: string }) {
  if (rows.length === 0) return <p className="muted small">{empty ?? 'No records in this period.'}</p>;
  return <div className="table-wrap"><table><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>;
}
const Report = <T,>({ state, children }: { state: ReturnType<typeof useAsync<T>>; children: (d: T) => ReactNode }) => {
  if (state.status === 'loading') return <Spinner />;
  if (state.status === 'error') {
    const e = state.error;
    if (e instanceof ApiError && e.status === 403) return <AccessDenied />;
    return <ErrorState message={e instanceof ApiError && e.status === 400 ? e.message : undefined} onRetry={state.reload} />;
  }
  return <>{children(state.data)}</>;
};

function UsersTab({ q }: { q: string }) {
  const r = useAsync(() => api<UsersReport>(`/admin/analytics/users${q}`), q);
  return <Report state={r}>{(d) => (
    <div className="stack">
      <div className="grid grid-3">
        <Metric label="Registered users" value={num(d.total)} hint="All accounts, regardless of the date range" />
        <Metric label="New registrations" value={num(d.newUsers)} hint={`${d.range.from} to ${d.range.to}`} />
        <Metric label="Members with access" value={num(d.membership.withAccess)} hint={`${num(d.membership.withoutAccess)} without a subscription`} />
      </div>
      <h3>Active users</h3>
      <p className="muted small">People with at least one recorded action in the window ending {new Date(d.active.asOf).toLocaleDateString(undefined, { timeZone: 'UTC' })}. Logins and page views are not recorded, so this is a lower bound.</p>
      <div className="grid grid-3">
        {d.active.windows.map((w) => <Metric key={w.windowDays} label={w.windowDays === 1 ? 'Last 24 hours' : `Last ${w.windowDays} days`} value={num(w.users)} hint={w.shareOfRegistered === null ? undefined : `${pct(w.shareOfRegistered)} of registered users`} />)}
      </div>
      <BarChart title="New registrations" series={[{ name: 'New users', color: COLORS.accent }]} points={d.registrations.map((p) => ({ label: bucketLabel(p.bucket), values: [p.newUsers] }))} />
      <h3>By role</h3>
      <Table head={['Role', 'Accounts']} rows={d.roles.map((x) => [x.role, num(x.users)])} />
      <Definitions items={d.definitions} note={d.note} />
    </div>
  )}</Report>;
}

function RevenueTab({ q }: { q: string }) {
  const r = useAsync(() => api<RevenueReport>(`/admin/analytics/revenue${q}`), q);
  return <Report state={r}>{(d) => (
    <div className="stack">
      <h3>Revenue (verified payments)</h3>
      {d.totals.length === 0 ? <EmptyState title="No revenue in this period" message="No payment was verified as successful in these dates. Pending and failed payments are never counted." /> : d.totals.map((t) => (
        <div className="grid grid-3" key={t.currency} aria-label={`Revenue in ${t.currency}`}>
          <Metric label={`Gross (${t.currency})`} value={formatMoney(t.grossMinor, t.currency)} hint={`${num(t.payments)} payments`} />
          <Metric label={`Refunds (${t.currency})`} value={formatMoney(t.refundedMinor, t.currency)} hint={`${num(t.refundedPayments)} payments refunded`} />
          <Metric label={`Net (${t.currency})`} value={formatMoney(t.netMinor, t.currency)} hint="Gross minus refunds" />
        </div>
      ))}
      {d.series.map((s) => (
        <BarChart key={s.currency} title={`Revenue over time (${s.currency})`} format={(n) => formatMoney(n, s.currency)}
          series={[{ name: 'Net', color: COLORS.positive }, { name: 'Refunded', color: COLORS.negative }]} points={s.points.map((p) => ({ label: bucketLabel(p.bucket), values: [p.netMinor, p.refundedMinor] }))} />
      ))}
      <div className="grid grid-2">
        <div><h3>By payment method</h3><Table head={['Method', 'Currency', 'Gross', 'Net']} rows={d.byProvider.map((x) => [x.provider, x.currency, formatMoney(x.grossMinor, x.currency), formatMoney(x.netMinor, x.currency)])} /></div>
        <div><h3>Plans and products</h3><Table head={['Source', 'Currency', 'Gross', 'Net']} rows={d.bySource.map((x) => [x.kind === 'plan' ? 'Subscription plans' : 'Marketplace products', x.currency, formatMoney(x.grossMinor, x.currency), formatMoney(x.netMinor, x.currency)])} /></div>
      </div>
      <h3>Payment attempts in this period</h3>
      <div className="grid grid-3">
        <Metric label="Succeeded" value={num(d.attempts.succeeded)} /><Metric label="Failed" value={num(d.attempts.failed)} hint="Not revenue" />
        <Metric label="Cancelled" value={num(d.attempts.cancelled)} hint="Not revenue" /><Metric label="Pending" value={num(d.attempts.pending)} hint="Not revenue until verified" />
      </div>
      <h3>Subscriptions</h3>
      <p className="muted small">States are a snapshot as of now and ignore the date range.</p>
      <div className="grid grid-3">
        <Metric label="Active" value={num(d.subscriptions.states.active)} /><Metric label="In grace period" value={num(d.subscriptions.states.grace)} hint="Renewal overdue, access kept" />
        <Metric label="Expired" value={num(d.subscriptions.states.expired)} /><Metric label="Cancelled" value={num(d.subscriptions.states.cancelled)} hint="Ended by an administrator" />
        <Metric label="New in this period" value={num(d.subscriptions.new)} hint="First-time subscriptions; renewals are not new" />
      </div>
      <BarChart title="New subscriptions" series={[{ name: 'Paid', color: COLORS.accent }, { name: 'Granted by admin', color: COLORS.muted }]} points={d.subscriptions.series.map((p) => ({ label: bucketLabel(p.bucket), values: [p.paid, p.granted] }))} />
      <Table head={['Plan', 'Subscribers with access']} rows={d.subscriptions.plans.map((p) => [p.planName, num(p.subscribers)])} empty="No subscribers with access right now." />
      <Definitions items={d.definitions} note={d.note} />
    </div>
  )}</Report>;
}

function SignalsTab({ q, filters, setFilters }: { q: string; filters: Record<string, string>; setFilters: (f: Record<string, string>) => void }) {
  const r = useAsync(() => api<SignalsReport>(`/admin/analytics/signals${q}`), q);
  const [asset, setAsset] = useState(filters.asset ?? '');
  const sel = (key: string, label: string, options: string[]) => (
    <div className="field"><label htmlFor={`sf-${key}`}>{label}</label>
      <select id={`sf-${key}`} className="input" value={filters[key] ?? ''} onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}><option value="">All</option>{options.map((o) => <option key={o} value={o}>{o}</option>)}</select></div>
  );
  return (
    <div className="stack">
      <form className="range-bar" aria-label="Signal filters" onSubmit={(e) => { e.preventDefault(); setFilters({ ...filters, asset: asset.trim().toUpperCase() }); }}>
        <div className="field"><label htmlFor="sf-asset">Instrument</label><input id="sf-asset" className="input" placeholder="e.g. XAUUSD" maxLength={20} value={asset} onChange={(e) => setAsset(e.target.value)} /></div>
        {sel('direction', 'Direction', ['buy', 'sell'])}{sel('timeframe', 'Timeframe', ['M5', 'M15', 'M30', 'H1', 'H4', 'D1'])}{sel('visibility', 'Access', ['free', 'premium'])}
        <Button type="submit" variant="secondary">Apply instrument</Button>
      </form>
      <Report state={r}>{(d) => {
        const s = d.summary; const min = (d.methodology.minScored as number | undefined) ?? 10;
        return (
          <div className="stack">
            <div className="grid grid-3">
              <Metric label="Published" value={num(s.eligible)} hint="Signals created in the period" />
              <Metric label="Winning" value={num(s.win)} /><Metric label="Losing" value={num(s.loss)} />
              <Metric label="Break-even" value={num(s.breakeven)} /><Metric label="Unresolved (open)" value={num(s.open)} hint={`${num(s.cancelled)} cancelled, ${num(s.expired)} expired`} />
              <Metric label="Win rate" value={s.sufficient && s.winRate !== null ? `${s.winRate}%` : 'Not enough data'} hint={s.sufficient ? `Of ${num(s.scored)} scored signals` : `${num(s.scored)} of ${min} scored signals needed`} />
              <Metric label="Average planned R:R" value={s.plannedRR.value === null ? '—' : s.plannedRR.value.toFixed(2)} hint={`${num(s.plannedRR.n)} signals`} />
              <Metric label="Average realized R" value={s.realizedR.value === null ? '—' : s.realizedR.value.toFixed(2)} hint={`${num(s.realizedR.n)} signals${s.realizedR.unavailable ? `, ${s.realizedR.unavailable} not stateable in R` : ''}`} />
            </div>
            {s.eligible === 0 && <EmptyState title="No signals in this period" message="Change the dates or filters to see results." />}
            <BarChart title="Signals published" series={[{ name: 'Wins', color: COLORS.positive }, { name: 'Losses', color: COLORS.negative }, { name: 'Other', color: COLORS.muted }]}
              points={d.series.map((p) => ({ label: bucketLabel(p.bucket), values: [p.wins, p.losses, p.published - p.wins - p.losses] }))} />
            <h3>By instrument</h3>
            <Table head={['Instrument', 'Published', 'Wins', 'Losses', 'Win rate']} rows={d.byAsset.map((g) => [g.key, num(g.eligible), num(g.win), num(g.loss), g.sufficient && g.winRate !== null ? `${g.winRate}%` : <span className="muted">Not enough data</span>])} />
            {d.unavailable.map((u) => <Alert key={u.metric} kind="info">Not available: {u.metric}. {u.reason}</Alert>)}
            <Definitions items={d.definitions} note={d.note} />
          </div>
        );
      }}</Report>
    </div>
  );
}

function MarketplaceTab({ q }: { q: string }) {
  const r = useAsync(() => api<MarketplaceReport>(`/admin/analytics/marketplace${q}`), q);
  return <Report state={r}>{(d) => (
    <div className="stack">
      <div className="grid grid-3">
        <Metric label="Published products" value={num(d.products.byStatus.published ?? 0)} hint={`${num(d.products.publishedInRange)} first published in this period`} />
        <Metric label="Paid purchases" value={num(d.acquisitions.paid)} hint={`${num(d.acquisitions.refunded)} refunded`} />
        <Metric label="Free acquisitions" value={num(d.acquisitions.free)} hint="Shown separately from purchases" />
        <Metric label="Downloads" value={num(d.downloads.total)} hint={`${num(d.downloads.uniqueDownloaders)} different people`} />
        <Metric label="Average rating" value={d.reviews.average === null ? '—' : `${d.reviews.average} / 5`} hint={`${num(d.reviews.counted)} counted reviews, ${num(d.reviews.newInRange)} new`} />
      </div>
      <BarChart title="Acquisitions" series={[{ name: 'Paid', color: COLORS.accent }, { name: 'Free', color: COLORS.muted }]} points={d.acquisitions.series.map((p) => ({ label: bucketLabel(p.bucket), values: [p.paid, p.free] }))} />
      <BarChart title="Downloads" series={[{ name: 'Downloads', color: COLORS.positive }]} points={d.downloads.series.map((p) => ({ label: bucketLabel(p.bucket), values: [p.downloads] }))} />
      <h3>Most popular products</h3>
      <Table head={['Product', 'Paid', 'Free', 'Downloads', 'Rating']} rows={d.popularity.map((p) => [p.name, num(p.paid), num(p.free), num(p.downloads), p.rating.avg === null ? <span className="muted">No reviews</span> : `${p.rating.avg} (${p.rating.n})`])} empty="No product was acquired in this period." />
      <h3>Rating distribution</h3>
      <Table head={['Stars', 'Reviews']} rows={d.reviews.distribution.map((x) => [`${x.rating}`, num(x.reviews)])} />
      <p className="muted small">Marketplace revenue is shown under Subscriptions and revenue (Plans and products).</p>
      <Definitions items={d.definitions} note={d.note} />
    </div>
  )}</Report>;
}

function CommunityTab({ q }: { q: string }) {
  const r = useAsync(() => api<CommunityReport>(`/admin/analytics/community${q}`), q);
  return <Report state={r}>{(d) => (
    <div className="stack">
      <div className="grid grid-3">
        <Metric label="Messages posted" value={num(d.messages.total)} hint={`${num(d.messages.removedOrHidden)} later removed or hidden`} />
        <Metric label="Active participants" value={num(d.messages.participants)} hint="People who posted; reading is not recorded" />
        <Metric label="Rooms" value={num(d.rooms.active)} hint={`${num(d.rooms.archived)} archived`} />
        <Metric label="Reports filed" value={num(d.moderation.reportsFiled)} hint={`${num(d.moderation.openNow)} open right now`} />
        <Metric label="Messages hidden" value={num(d.moderation.messagesHidden)} />
      </div>
      <BarChart title="Messages posted" series={[{ name: 'Messages', color: COLORS.accent }]} points={d.messages.series.map((p) => ({ label: bucketLabel(p.bucket), values: [p.messages] }))} />
      <h3>Busiest rooms</h3>
      <Table head={['Room', 'Messages', 'People posting']} rows={d.rooms.busiest.map((x) => [x.name, num(x.messages), num(x.posters)])} empty="No messages were posted in this period." />
      <h3>Moderation</h3>
      <div className="grid grid-2">
        <div><h4>Reports filed, by reason</h4><Table head={['Reason', 'Reports']} rows={Object.entries(d.moderation.byReason).map(([k, v]) => [k.replace(/_/g, ' '), num(v)])} /></div>
        <div><h4>Closed in this period</h4><Table head={['Outcome', 'Reports']} rows={Object.entries(d.moderation.closedInRange).map(([k, v]) => [k, num(v)])} />
          <h4>Restrictions issued</h4><Table head={['Type', 'Count']} rows={Object.entries(d.moderation.restrictionsIssued).map(([k, v]) => [k, num(v)])} /></div>
      </div>
      <BarChart title="Reports filed" series={[{ name: 'Reports', color: COLORS.negative }]} points={d.moderation.series.map((p) => ({ label: bucketLabel(p.bucket), values: [p.reports] }))} />
      <Definitions items={d.definitions} note={d.note} />
    </div>
  )}</Report>;
}

export default function AdminAnalytics() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([k]) => k === params.get('tab'))?.[0] ?? 'users') as Tab;
  const initial = presetRange(30);
  const [applied, setApplied] = useState({ from: params.get('from') ?? initial.from, to: params.get('to') ?? initial.to });
  const [draft, setDraft] = useState(applied);
  const [sig, setSig] = useState<Record<string, string>>({});
  const problem = checkRange(draft.from, draft.to);
  const apply = (r: { from: string; to: string }) => { setApplied(r); setDraft(r); const p = new URLSearchParams(params); p.set('from', r.from); p.set('to', r.to); setParams(p, { replace: true }); };
  const q = query({ from: applied.from, to: applied.to });
  const sq = query({ from: applied.from, to: applied.to, ...sig });
  return (
    <div className="stack">
      <div className="page-head"><h1>Analytics</h1><p className="muted">Business and usage figures from recorded data. All dates are UTC.</p></div>
      <form className="range-bar" aria-label="Date range" onSubmit={(e) => { e.preventDefault(); if (!problem) apply(draft); }}>
        <div className="field"><label htmlFor="an-from">From</label><input id="an-from" type="date" className="input" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></div>
        <div className="field"><label htmlFor="an-to">To</label><input id="an-to" type="date" className="input" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></div>
        <Button type="submit" disabled={problem !== null}>Apply range</Button>
      </form>
      <div className="range-presets" role="group" aria-label="Quick ranges">{PRESETS.map((p) => <Button key={p.days} small variant="secondary" onClick={() => apply(presetRange(p.days))}>{p.label}</Button>)}</div>
      {problem && <Alert>{problem}</Alert>}
      <div className="tabs-row" role="tablist" aria-label="Analytics categories">
        {TABS.map(([k, label]) => <button key={k} role="tab" id={`tab-${k}`} aria-selected={tab === k} aria-controls="analytics-panel" onClick={() => { const p = new URLSearchParams(params); p.set('tab', k); setParams(p, { replace: true }); }}>{label}</button>)}
      </div>
      <div role="tabpanel" id="analytics-panel" aria-labelledby={`tab-${tab}`}>
        <p className="muted small">Showing <Badge>{applied.from}</Badge> to <Badge>{applied.to}</Badge></p>
        {tab === 'users' && <UsersTab q={q} />}
        {tab === 'revenue' && <RevenueTab q={q} />}
        {tab === 'signals' && <SignalsTab q={sq} filters={sig} setFilters={setSig} />}
        {tab === 'marketplace' && <MarketplaceTab q={q} />}
        {tab === 'community' && <CommunityTab q={q} />}
      </div>
    </div>
  );
}
