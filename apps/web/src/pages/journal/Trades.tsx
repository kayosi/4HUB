import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { duration, shortDateTime, signedMoney, tone, type Trade } from '../../lib/journal';
import { formatMoney } from '../../lib/billing';
import { Button, Card, Field, Spinner } from '../../components/ui';
import { EmptyState, ErrorState } from '../../components/ui/states';

interface Page { trades: Trade[]; total: number; hasMore: boolean }
const PAGE = 25;
const num = (n: number | null) => (n === null ? '—' : String(n));

export default function Trades() {
  const [p, setP] = useSearchParams();
  const qs = new URLSearchParams();
  for (const k of ['from', 'to']) if (p.get(k)) qs.set(k, p.get(k)!);
  const key = qs.toString();
  const first = useAsync(() => api<Page>(`/journal/trades?${qs.toString()}${key ? '&' : ''}limit=${PAGE}`), key);
  const [more, setMore] = useState<{ key: string; rows: Trade[]; hasMore: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const extra = more && more.key === key ? more : { rows: [] as Trade[], hasMore: null as boolean | null }; // extra pages belong to the filters they were loaded with
  const set = (k: string, v: string) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); setP(n, { replace: true }); };
  const loadMore = async (base: Page) => {
    setBusy(true);
    try {
      const offset = base.trades.length + extra.rows.length;
      const r = await api<Page>(`/journal/trades?${qs.toString()}${key ? '&' : ''}limit=${PAGE}&offset=${offset}`);
      setMore({ key, rows: [...extra.rows, ...r.trades], hasMore: r.hasMore });
    } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <form className="filter-bar" onSubmit={(e) => e.preventDefault()} aria-label="Filters">
        <Field label="From" type="date" value={p.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} />
        <Field label="To" type="date" value={p.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} />
      </form>
      {first.status === 'loading' && <Spinner label="Loading trades" />}
      {first.status === 'error' && <ErrorState message={first.error.message} onRetry={first.reload} />}
      {first.status === 'ready' && (() => {
        const rows = [...first.data.trades, ...extra.rows];
        const hasMore = extra.hasMore ?? first.data.hasMore;
        if (rows.length === 0) return <Card><EmptyState title="No trades to show" message="Trades appear here when they are imported from a connected trading account. None have been imported." /></Card>;
        return (
          <Card>
            <div className="table-scroll">
              <table className="table">
                <caption className="sr-only">Trade history, newest first</caption>
                <thead><tr><th>Symbol</th><th>Side</th><th>Opened</th><th>Closed</th><th>Volume</th><th>Entry</th><th>Exit</th><th>SL</th><th>TP</th><th>Fees</th><th>Duration</th><th>Result</th><th><span className="sr-only">Notes</span></th></tr></thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id}>
                      <td><strong>{t.symbol}</strong></td><td>{t.direction === 'buy' ? 'Buy' : 'Sell'}</td><td>{shortDateTime(t.openedAt)}</td>
                      <td>{t.closedAt ? shortDateTime(t.closedAt) : 'Open'}</td><td>{t.volume}</td><td>{t.entryPrice}</td><td>{num(t.exitPrice)}</td><td>{num(t.stopLoss)}</td><td>{num(t.takeProfit)}</td>
                      <td>{formatMoney(Math.abs(t.commissionMinor + t.swapMinor + t.feeMinor), t.currency)}</td><td>{duration(t.durationSeconds)}</td>
                      <td className={tone(t.netMinor)}>{t.netMinor === null ? '—' : signedMoney(t.netMinor, t.currency)}</td>
                      <td><Link to={`/journal/entries/new?tradeId=${t.id}`}>Add note</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hasMore && <Button variant="secondary" loading={busy} onClick={() => loadMore(first.data)}>Load more</Button>}
          </Card>
        );
      })()}
    </div>
  );
}
