import { useMeta } from '../lib/useMeta';
import { lazy, Suspense, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Card } from '../components/ui';
import { Spinner } from '../components/ui';
import { DEFAULT_INTERVAL, DEFAULT_SYMBOL, INTERVALS, SYMBOLS, isKnownInterval, isKnownSymbol } from '../lib/tradingview';

const TradingViewChart = lazy(() => import('../components/markets/TradingViewChart'));

/** Market analysis: TradingView's Advanced Real-Time Chart. Charting only, there is no order entry here. */
export default function Markets() {
  useMeta('Markets', 'Study markets on TradingView charts inside 4Hub Trading Lab.');
  const [params, setParams] = useSearchParams();
  const qs = params.get('symbol') ?? '';
  const qi = params.get('interval') ?? '';
  const [symbol, setSymbolState] = useState(isKnownSymbol(qs) ? qs : DEFAULT_SYMBOL);
  const [interval, setIntervalState] = useState(isKnownInterval(qi) ? qi : DEFAULT_INTERVAL);
  const choose = (next: { symbol?: string; interval?: string }) => {
    const s = next.symbol ?? symbol;
    const i = next.interval ?? interval;
    setSymbolState(s);
    setIntervalState(i);
    setParams({ symbol: s, interval: i }, { replace: true }); // shareable, and survives a reload
  };
  const current = SYMBOLS.find((x) => x.id === symbol);
  return (
    <div className="container page">
      <header className="page-head page-head-split">
        <div>
          <h1>Markets</h1>
          <p className="muted">Live charts for market analysis. Pick an instrument and timeframe, or use the chart's own symbol search and tools.</p>
        </div>
        <Link className="btn btn-secondary btn-sm" to="/signals">View signals</Link>
      </header>
      <div className="chart-controls" role="group" aria-label="Chart controls">
        <div className="chip-row" role="group" aria-label="Instrument">
          {SYMBOLS.map((s) => (
            <button key={s.id} type="button" className="chip" aria-pressed={s.id === symbol} onClick={() => choose({ symbol: s.id })}>{s.label}</button>
          ))}
        </div>
        <div className="chip-row" role="group" aria-label="Timeframe">
          {INTERVALS.map((i) => (
            <button key={i.id} type="button" className="chip" aria-pressed={i.id === interval} onClick={() => choose({ interval: i.id })}>{i.label}</button>
          ))}
        </div>
      </div>
      <Suspense fallback={<Card><Spinner label="Loading chart" /></Card>}>
        <TradingViewChart symbol={symbol} interval={interval} title={`${current?.label ?? symbol} chart`} />
      </Suspense>
      <p className="muted small" style={{ marginTop: 12 }}>
        Charts are for analysis. 4Hub Trading Lab does not execute trades, connect to brokers or guarantee any outcome, and trading carries risk of loss.
      </p>
    </div>
  );
}
