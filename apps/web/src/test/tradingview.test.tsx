import '@testing-library/jest-dom/vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { TradingViewChart } from '../components/markets/TradingViewChart';
import { TV_ELEMENT, TV_LOAD_TIMEOUT_MS, TV_SCRIPT_URL, __resetTradingViewLoader, loadTradingView } from '../lib/tradingview';

/**
 * jsdom downloads no scripts, so the "network" is simulated: dispatching `error` on the injected <script> is a blocked or unreachable TradingView,
 * and defining the custom element is the widget script having loaded. The FAILURE cases come first because defining an element is permanent
 * for the rest of this file.
 */
const scripts = () => document.querySelectorAll<HTMLScriptElement>('script[data-tradingview-widget]');
const widgets = () => document.querySelectorAll(TV_ELEMENT);

beforeEach(() => { __resetTradingViewLoader(); });
afterEach(() => { document.querySelectorAll('script[data-tradingview-widget]').forEach((s) => s.remove()); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('loading TradingView safely (failures)', () => {
  it('injects one module script from the official widget host, shared by every caller', () => {
    const a = loadTradingView();
    const b = loadTradingView();
    a.catch(() => undefined);
    expect(a).toBe(b);
    expect(scripts()).toHaveLength(1);
    const tag = scripts()[0]!;
    expect(tag.src).toBe(TV_SCRIPT_URL);
    expect(tag.type).toBe('module');
    expect(TV_SCRIPT_URL).toBe('https://widgets.tradingview-widget.com/w/en/tv-advanced-chart.js');
    tag.dispatchEvent(new Event('error'));
  });

  it('rejects when the script cannot be reached, cleans up, and allows a retry', async () => {
    const first = loadTradingView();
    scripts()[0]!.dispatchEvent(new Event('error'));
    await expect(first).rejects.toThrow(/could not be reached/);
    expect(scripts()).toHaveLength(0);
    const again = loadTradingView();
    again.catch(() => undefined);
    expect(scripts()).toHaveLength(1); // a fresh attempt, not a stuck promise
    scripts()[0]!.dispatchEvent(new Event('error'));
  });

  it('gives up after the timeout instead of showing a spinner forever', async () => {
    vi.useFakeTimers();
    const p = loadTradingView();
    const assertion = expect(p).rejects.toThrow(/too long/);
    await vi.advanceTimersByTimeAsync(TV_LOAD_TIMEOUT_MS + 10);
    await assertion;
  });
});

describe('TradingViewChart fallback behaviour', () => {
  it('shows a recoverable message, keeps the attribution, and retries', async () => {
    render(<TradingViewChart symbol="OANDA:XAUUSD" interval="60" />);
    expect(screen.getByRole('status')).toHaveTextContent(/loading tradingview chart/i);
    act(() => { scripts()[0]!.dispatchEvent(new Event('error')); });
    expect(await screen.findByRole('alert')).toHaveTextContent(/chart could not be loaded/i);
    expect(widgets()).toHaveLength(0);
    // Attribution and the "not a trading feature" note stay visible even when the chart does not load.
    const attribution = screen.getByRole('link', { name: 'TradingView' });
    expect(attribution).toHaveAttribute('href', 'https://www.tradingview.com/');
    expect(attribution).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(screen.getByText(/does not provide this data feed or place trades/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open on TradingView' })).toHaveAttribute('href', expect.stringContaining(encodeURIComponent('OANDA:XAUUSD')));

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(scripts()).toHaveLength(1);
    act(() => { scripts()[0]!.dispatchEvent(new Event('error')); });
  });

  it('reports which Content-Security-Policy directive blocked TradingView', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<TradingViewChart symbol="OANDA:XAUUSD" interval="60" />);
    const violation = Object.assign(new Event('securitypolicyviolation'), { blockedURI: 'https://www.tradingview-widget.com/embed/x', effectiveDirective: 'frame-src' });
    act(() => { document.dispatchEvent(violation); });
    expect(await screen.findByRole('alert')).toHaveTextContent(/blocked: frame-src/);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('frame-src'));
    act(() => { scripts()[0]?.dispatchEvent(new Event('error')); });
  });

  it('ignores policy violations that have nothing to do with TradingView', () => {
    render(<TradingViewChart symbol="OANDA:XAUUSD" interval="60" />);
    const other = Object.assign(new Event('securitypolicyviolation'), { blockedURI: 'https://example.com/x.js', effectiveDirective: 'script-src' });
    act(() => { document.dispatchEvent(other); });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    act(() => { scripts()[0]?.dispatchEvent(new Event('error')); });
  });

  it('waits until the chart is near the screen before contacting TradingView', async () => {
    let fire: (e: Partial<IntersectionObserverEntry>[]) => void = () => undefined;
    vi.stubGlobal('IntersectionObserver', class { constructor(cb: (e: Partial<IntersectionObserverEntry>[]) => void) { fire = cb; } observe() {} disconnect() {} });
    render(<TradingViewChart symbol="OANDA:XAUUSD" interval="60" deferUntilVisible />);
    expect(screen.getByRole('status')).toHaveTextContent(/scroll here/i);
    expect(scripts()).toHaveLength(0); // no third-party request yet
    act(() => fire([{ isIntersecting: true }]));
    expect(scripts()).toHaveLength(1);
    act(() => { scripts()[0]!.dispatchEvent(new Event('error')); });
  });
});

describe('TradingViewChart when the widget loads', () => {
  beforeEach(() => {
    if (!customElements.get(TV_ELEMENT)) customElements.define(TV_ELEMENT, class extends HTMLElement {});
  });

  it('renders one dark-themed widget and needs no extra script once it is registered', async () => {
    render(<TradingViewChart symbol="OANDA:XAUUSD" interval="60" />);
    const el = await vi.waitFor(() => { const e = document.querySelector(TV_ELEMENT); if (!e) throw new Error('not yet'); return e; });
    expect(el).toHaveAttribute('symbol', 'OANDA:XAUUSD');
    expect(el).toHaveAttribute('interval', '60');
    expect(el).toHaveAttribute('theme', 'dark');
    expect(widgets()).toHaveLength(1);
    expect(scripts()).toHaveLength(0);
  });

  it('updates the same widget in place when the symbol changes (no second instance), and removes it on unmount', async () => {
    const { rerender, unmount } = render(<TradingViewChart symbol="OANDA:XAUUSD" interval="60" />);
    const el = await vi.waitFor(() => { const e = document.querySelector(TV_ELEMENT); if (!e) throw new Error('not yet'); return e; });
    rerender(<TradingViewChart symbol="FX:EURUSD" interval="240" />);
    expect(widgets()).toHaveLength(1);
    expect(document.querySelector(TV_ELEMENT)).toBe(el); // same DOM node
    expect(el).toHaveAttribute('symbol', 'FX:EURUSD');
    expect(el).toHaveAttribute('interval', '240');
    unmount();
    expect(widgets()).toHaveLength(0);
  });

  it('gives the chart an explicit height, which the widget needs to render', async () => {
    const { container } = render(<TradingViewChart symbol="OANDA:XAUUSD" interval="60" height="420px" />);
    await vi.waitFor(() => expect(widgets()).toHaveLength(1));
    expect((container.querySelector('.tv-box') as HTMLElement).style.height).toBe('420px');
  });
});

describe('Markets page', () => {
  const stub = () => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: { code: 'UNAUTHENTICATED', message: 'x' } }) }) as Response));
  const renderMarkets = (path = '/markets') => render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
  const widget = async () => vi.waitFor(() => { const e = document.querySelector(TV_ELEMENT); if (!e) throw new Error('not yet'); return e; });

  it('defaults to XAUUSD on the hourly chart, and lets visitors change symbol and timeframe', async () => {
    stub();
    renderMarkets();
    expect(await screen.findByRole('heading', { name: 'Markets', level: 1 })).toBeInTheDocument();
    const el = await widget();
    expect(el).toHaveAttribute('symbol', 'OANDA:XAUUSD');
    expect(screen.getByRole('button', { name: 'XAUUSD' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'EURUSD' }));
    expect(el).toHaveAttribute('symbol', 'FX:EURUSD');
    expect(screen.getByRole('button', { name: 'EURUSD' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'XAUUSD' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(screen.getByRole('button', { name: '4H' }));
    expect(el).toHaveAttribute('interval', '240');
    expect(widgets()).toHaveLength(1);
  });

  it('honours a shared link, and ignores a symbol that is not on the list instead of passing it to the widget', async () => {
    stub();
    renderMarkets('/markets?symbol=FX:GBPUSD&interval=1D');
    expect(await (await widget())).toHaveAttribute('symbol', 'FX:GBPUSD');
    expect(document.querySelector(TV_ELEMENT)).toHaveAttribute('interval', '1D');
  });

  it('falls back to the defaults for unknown values', async () => {
    stub();
    renderMarkets('/markets?symbol=%3Cscript%3Ealert(1)%3C/script%3E&interval=banana');
    const el = await widget();
    expect(el).toHaveAttribute('symbol', 'OANDA:XAUUSD');
    expect(el).toHaveAttribute('interval', '60');
  });

  it('states what the chart is not, and shows the attribution', async () => {
    stub();
    renderMarkets();
    expect(await screen.findByText(/does not execute trades, connect to brokers/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'TradingView' })).toBeInTheDocument();
  });
});
