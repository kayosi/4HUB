/**
 * TradingView Advanced Real-Time Chart (official Web Component widget, https://www.tradingview.com/widget-docs/).
 * This is TradingView's chart and TradingView's market data: it is not a 4HUB data feed, it has no broker connection and it cannot place orders.
 * No API key is needed, so nothing secret exists in the frontend.
 */
export const TV_SCRIPT_URL = 'https://widgets.tradingview-widget.com/w/en/tv-advanced-chart.js';
export const TV_ELEMENT = 'tv-advanced-chart';
export const TV_HOME = 'https://www.tradingview.com/';
export const TV_LOAD_TIMEOUT_MS = 20_000;

export interface MarketSymbol { id: string; label: string; group: 'Metals' | 'Forex' | 'Crypto' }
export const DEFAULT_SYMBOL = 'OANDA:XAUUSD';
export const SYMBOLS: MarketSymbol[] = [
  { id: 'OANDA:XAUUSD', label: 'XAUUSD', group: 'Metals' },
  { id: 'FX:EURUSD', label: 'EURUSD', group: 'Forex' },
  { id: 'FX:GBPUSD', label: 'GBPUSD', group: 'Forex' },
  { id: 'FX:USDJPY', label: 'USDJPY', group: 'Forex' },
  { id: 'BITSTAMP:BTCUSD', label: 'BTCUSD', group: 'Crypto' },
];
export const DEFAULT_INTERVAL = '60';
export const INTERVALS: { id: string; label: string }[] = [
  { id: '15', label: '15m' },
  { id: '60', label: '1H' },
  { id: '240', label: '4H' },
  { id: '1D', label: '1D' },
];
export const isKnownSymbol = (s: string) => SYMBOLS.some((x) => x.id === s);
export const isKnownInterval = (s: string) => INTERVALS.some((x) => x.id === s);

let loader: Promise<void> | null = null;

/**
 * Loads TradingView's widget script exactly once per page (shared by every chart instance) and resolves when the custom element is defined.
 * The URL is a constant; nothing from the page, the API or the user is ever put into markup. A failure is not cached, so a retry can try again.
 */
export function loadTradingView(): Promise<void> {
  if (typeof customElements === 'undefined') return Promise.reject(new Error('Custom elements are not supported'));
  if (customElements.get(TV_ELEMENT)) return Promise.resolve();
  if (loader) return loader;
  loader = new Promise<void>((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>('script[data-tradingview-widget]');
    const timer = window.setTimeout(() => fail(new Error('TradingView took too long to load')), TV_LOAD_TIMEOUT_MS);
    const fail = (err: Error) => {
      window.clearTimeout(timer);
      script?.remove(); // so a retry starts clean instead of finding a dead tag
      loader = null;
      reject(err);
    };
    if (!script) {
      script = document.createElement('script');
      script.type = 'module';
      script.src = TV_SCRIPT_URL;
      script.async = true;
      script.dataset.tradingviewWidget = 'advanced-chart';
      script.addEventListener('error', () => fail(new Error('TradingView could not be reached')));
      document.head.appendChild(script);
    }
    customElements.whenDefined(TV_ELEMENT).then(() => {
      window.clearTimeout(timer);
      resolve();
    }, () => fail(new Error('TradingView widget failed to register')));
  });
  return loader;
}

/** Test helper: forget a cached/failed load. */
export const __resetTradingViewLoader = () => { loader = null; };
