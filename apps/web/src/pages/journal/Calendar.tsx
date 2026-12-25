import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { signedMoney, today, tone, type Calendar as Data, type Entry, type Trade } from '../../lib/journal';
import { Button, ButtonLink, Card, Spinner } from '../../components/ui';
import { ErrorState } from '../../components/ui/states';

const shift = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
const title = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const count = (n: number) => `${n} trade${n === 1 ? '' : 's'}`;

/** A month of results. Profit and loss are told apart by sign and text, not only colour. */
export default function Calendar() {
  const [p, setP] = useSearchParams();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(p.get('month') ?? '') ? p.get('month')! : today().slice(0, 7);
  const [day, setDay] = useState<string>();
  const s = useAsync(() => api<Data>(`/journal/calendar?month=${month}`), month);
  const go = (m: string) => { setDay(undefined); setP({ month: m }, { replace: true }); };
  const first = new Date(`${month}-01T00:00:00Z`);
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const blanks = (first.getUTCDay() + 6) % 7;

  return (
    <div className="stack">
      <div className="row row-between">
        <Button variant="secondary" small onClick={() => go(shift(month, -1))}>Previous month</Button>
        <h2>{title(month)}</h2>
        <Button variant="secondary" small onClick={() => go(shift(month, 1))}>Next month</Button>
      </div>
      {s.status === 'loading' && <Spinner label="Loading calendar" />}
      {s.status === 'error' && <ErrorState message={s.error.message} onRetry={s.reload} />}
      {s.status === 'ready' && (
        <>
          {s.data.currencies.length === 0
            ? <p className="muted">No closed trades this month. Days with a journal entry are marked “Note”.</p>
            : s.data.currencies.map((c) => <p key={c.currency}>Month total ({c.currency}): <strong className={tone(c.totalMinor)}>{signedMoney(c.totalMinor, c.currency)}</strong> from {count(c.trades)}</p>)}
          <ol className="cal">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <li key={d} className="cal-head muted small" aria-hidden="true">{d}</li>)}
            {Array.from({ length: blanks }, (_, i) => <li key={`b${i}`} aria-hidden="true" />)}
            {Array.from({ length }, (_, i) => {
              const date = `${month}-${String(i + 1).padStart(2, '0')}`;
              const results = s.data.currencies.flatMap((c) => c.days.filter((d) => d.period === date).map((d) => ({ ...d, currency: c.currency })));
              const noted = s.data.journaled.includes(date);
              const net = results.length === 1 ? results[0]!.netMinor : null;
              const label = [date, ...results.map((r) => `${signedMoney(r.netMinor, r.currency)}, ${count(r.trades)}, ${r.wins} won, ${r.losses} lost`), noted ? 'journal entry' : ''].filter(Boolean).join(', ');
              return (
                <li key={date}>
                  <button type="button" className={`cal-day ${tone(net)}`} aria-pressed={day === date} aria-label={label} onClick={() => setDay(date)}>
                    <span>{i + 1}</span>
                    {results.map((r) => <span key={r.currency} className={`cal-net ${tone(r.netMinor)}`}>{signedMoney(r.netMinor, r.currency)}</span>)}
                    {noted && <span className="muted cal-note">Note</span>}
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="muted small">Days are UTC, counted by the time a trade closed. Currencies are never added together.</p>
          {day && <Day key={day} date={day} />}
        </>
      )}
    </div>
  );
}

function Day({ date }: { date: string }) {
  const s = useAsync(async () => {
    const [t, e] = await Promise.all([
      api<{ trades: Trade[] }>(`/journal/trades?from=${date}&to=${date}&limit=100`),
      api<{ entries: Entry[] }>('/journal/entries?kind=day&limit=50'),
    ]);
    return { trades: t.trades, entries: e.entries.filter((x) => x.periodStart === date) };
  }, date);
  return (
    <Card title={date}>
      {s.status === 'loading' && <Spinner />}
      {s.status === 'error' && <ErrorState message={s.error.message} onRetry={s.reload} />}
      {s.status === 'ready' && (
        <div className="stack">
          {s.data.trades.length === 0 && <p className="muted">No trades on this day.</p>}
          <ul className="plain-list">
            {s.data.trades.map((t) => <li key={t.id}><strong>{t.symbol}</strong> {t.direction}: <span className={tone(t.netMinor)}>{t.netMinor === null ? 'Open' : signedMoney(t.netMinor, t.currency)}</span></li>)}
            {s.data.entries.map((e) => <li key={e.id}><Link to={`/journal/entries/${e.id}`}>{e.title || 'Daily note'}</Link></li>)}
          </ul>
          <ButtonLink to={`/journal/entries/new?day=${date}`} variant="secondary" small>Write a note for this day</ButtonLink>
        </div>
      )}
    </Card>
  );
}
