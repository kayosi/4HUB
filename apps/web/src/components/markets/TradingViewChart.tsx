import { useTheme } from '../../lib/theme';
import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import { TV_ELEMENT, TV_HOME, loadTradingView } from '../../lib/tradingview';

interface Props {
  symbol: string;
  interval: string;
  /** Explicit height: the widget needs a parent with a real height to render. Any CSS length. */
  height?: string;
  /** Wait until the chart is scrolled near the viewport before contacting TradingView (public pages, dashboard preview). */
  deferUntilVisible?: boolean;
  title?: string;
}

type Phase = 'idle' | 'loading' | 'ready' | 'failed';

/**
 * TradingView's official Advanced Real-Time Chart. One <tv-advanced-chart> element per mounted component; symbol and interval are changed by
 * updating its attributes (the widget redraws in place), so switching symbols never creates a second widget or reloads the script.
 */
export function TradingViewChart({ symbol, interval, height = 'clamp(380px, 68vh, 720px)', deferUntilVisible = false, title = 'TradingView chart' }: Props) {
  const theme = useTheme();
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(!deferUntilVisible);
  const [attempt, setAttempt] = useState(0);
  // What the last load attempt produced. The phase is derived from it: no result for the current attempt means "loading".
  const [outcome, setOutcome] = useState<{ attempt: number; ok: boolean } | null>(null);
  const [blockedBy, setBlockedBy] = useState<string | null>(null);
  const phase: Phase = !visible ? 'idle' : blockedBy !== null ? 'failed' : outcome?.attempt === attempt ? (outcome.ok ? 'ready' : 'failed') : 'loading';

  useEffect(() => {
    if (visible) return;
    const el = box.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { setVisible(true); io.disconnect(); } }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    loadTradingView().then(() => { if (!cancelled) setOutcome({ attempt, ok: true }); }, () => { if (!cancelled) setOutcome({ attempt, ok: false }); });
    return () => { cancelled = true; };
  }, [visible, attempt]);

  // A blocked script or frame is silent for the visitor. Surface which CSP directive refused TradingView, so it is diagnosable, and show the fallback.
  useEffect(() => {
    if (!visible) return;
    const onViolation = (e: SecurityPolicyViolationEvent) => {
      if (!/tradingview/i.test(e.blockedURI)) return;
      console.warn(`[4HUB] Content-Security-Policy blocked TradingView: ${e.effectiveDirective} -> ${e.blockedURI}`);
      setBlockedBy(e.effectiveDirective);
    };
    document.addEventListener('securitypolicyviolation', onViolation);
    return () => document.removeEventListener('securitypolicyviolation', onViolation);
  }, [visible]);

  const retry = useCallback(() => { setBlockedBy(null); setAttempt((n) => n + 1); }, []);

  return (
    <figure className="tv-card">
      <div ref={box} className="tv-box" style={{ height }} aria-busy={phase === 'loading'}>
        {phase === 'ready' && createElement(TV_ELEMENT, { symbol, interval, theme, 'aria-label': title, style: { display: 'block', width: '100%', height: '100%' } })}
        {(phase === 'idle' || phase === 'loading') && (
          <div className="tv-status" role="status"><span className="spinner" aria-hidden="true" /> <span>{visible ? 'Loading TradingView chart…' : 'Chart loads when you scroll here'}</span></div>
        )}
        {phase === 'failed' && (
          <div className="tv-status tv-failed" role="alert">
            <strong>The chart could not be loaded.</strong>
            <span className="muted">
              TradingView may be unavailable or blocked by your network or browser{blockedBy ? ` (blocked: ${blockedBy})` : ''}. The rest of 4Hub Trading Lab is unaffected.
            </span>
            <span className="row">
              <button type="button" className="btn btn-secondary btn-sm" onClick={retry}>Try again</button>
              <a className="btn btn-secondary btn-sm" href={`${TV_HOME}chart/?symbol=${encodeURIComponent(symbol)}`} target="_blank" rel="noopener noreferrer">Open on TradingView</a>
            </span>
          </div>
        )}
      </div>
      <figcaption className="tv-attrib">
        Charts and market data by <a href={TV_HOME} target="_blank" rel="noopener noreferrer">TradingView</a>. For analysis only: 4Hub Trading Lab does not provide this data feed or place trades.
      </figcaption>
    </figure>
  );
}

export default TradingViewChart;
