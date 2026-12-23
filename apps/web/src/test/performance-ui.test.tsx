import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import type { FullSignal } from '../lib/signals';
import type { Counts, Group, LedgerRow, Report } from '../lib/performance';

afterEach(() => vi.unstubAllGlobals());

type Reply = { status?: number; body?: unknown };
type Handler = (url: string, init?: RequestInit) => Reply | undefined;
function mockFetch(role: string | null, handler: Handler) {
  const spy = vi.fn(async (url: string, init?: RequestInit) => {
    const own = handler(url, init);
    const r: Reply = own ?? (url === '/api/me'
      ? (role ? { body: { user: { id: 'u1', email: 'a@b.co', displayName: 'Ada', role, createdAt: '2026-01-01', country: null, tradingExperience: null, preferredAssets: [], notificationPrefs: { newSignals: true, signalUpdates: true, announcements: false }, access: { tier: 'free', premium: false } } } } : { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'x' } } })
      : { status: 404, body: { error: { code: 'NOT_FOUND', message: 'nf' } } });
    const status = r.status ?? 200;
    return { ok: status < 400, status, json: async () => r.body } as Response;
  });
  vi.stubGlobal('fetch', spy);
  return spy;
}
const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
const calls = (spy: ReturnType<typeof mockFetch>) => spy.mock.calls.map((c) => ({ url: String(c[0]), method: (c[1]?.method ?? 'GET') as string, body: c[1]?.body ? JSON.parse(String(c[1].body)) : undefined }));
const err = (status: number, code: string, message = 'x') => ({ status, body: { error: { code, message } } });

// ------------------------------------------------------------------------------------------------ fixtures
const counts = (o: Partial<Counts> = {}): Counts => {
  const c = { eligible: 0, win: 0, loss: 0, breakeven: 0, unscored: 0, open: 0, cancelled: 0, expired: 0, completed: 0, scored: 0, winRate: null as number | null, sufficient: false, ...o };
  return c;
};
const METHOD = {
  version: '1.0', minScored: 10, summary: 'These figures come from the signals 4HUB published and the outcomes 4Hub Trading Lab staff recorded for them. They are not independently audited.',
  period: 'A date range selects signals by the day they were published (UTC).', eligible: 'Every signal published in the period. Nothing is excluded or hidden.',
  disclaimer: 'Past performance does not guarantee future results. Trading involves a substantial risk of loss.',
  outcomes: [{ key: 'win', label: 'Win', definition: 'Closed with a take profit hit.' }, { key: 'loss', label: 'Loss', definition: 'Closed with the stop loss hit.' }],
  winRate: { formula: 'wins ÷ (wins + losses + breakevens), shown as a percentage', definition: 'Breakevens stay in the denominator.' },
  plannedRiskReward: { definition: 'Distance to take profit 1 over distance to the stop.' },
  realizedR: { definition: 'Result in units of the original risk.', assumptions: ['It assumes exits at the exact recorded price, with no spread or slippage.'] },
  notCalculated: ['Total or average pips: not added up across instruments.'], limitations: ['Outcomes are recorded by 4Hub Trading Lab staff.'],
};
const report = (summary: Partial<Counts> & Record<string, unknown> = {}, over: Partial<Report> = {}): Report => {
  const c = counts({ eligible: 19, win: 8, loss: 5, breakeven: 1, unscored: 1, open: 2, cancelled: 1, expired: 1, completed: 15, scored: 14, winRate: 57.1, sufficient: true, ...summary });
  return {
    methodology: METHOD as unknown as Report['methodology'], filters: { asset: null, direction: null, timeframe: null, visibility: null, from: null, to: null }, generatedAt: '2026-04-01T00:00:00Z', assets: ['EURUSD', 'XAUUSD'],
    summary: { ...c, plannedRR: { value: 2, n: 19 }, realizedR: { value: 0.83, n: 12, unavailable: 2 }, inconsistent: 0, corrected: 0, ...summary } as Report['summary'],
    byAsset: [{ key: 'XAUUSD', ...counts({ eligible: 10, win: 8, loss: 1, scored: 9, winRate: 88.9, sufficient: false }) }, { key: 'EURUSD', ...counts({ eligible: 12, win: 6, loss: 4, scored: 10, winRate: 60, sufficient: true }) }] as Group[],
    byDirection: [{ key: 'buy', ...c }] as Group[], byVisibility: [{ key: 'free', ...c }] as Group[], byMonth: [{ key: '2026-03', ...c }] as Group[], ...over,
  };
};
const row = (o: Partial<LedgerRow> = {}): LedgerRow => ({
  id: 'r1', asset: 'XAUUSD', direction: 'buy', timeframe: 'H1', visibility: 'free', outcome: 'win', result: 'tp_hit', lifecycle: 'tp_hit', createdAt: '2026-03-01T10:00:00Z',
  entryReachedAt: null, resultAt: null, closedAt: '2026-03-02T10:00:00Z', corrected: false, locked: false, tpLevel: 1, pips: 200, plannedRR: 2, realizedR: 2, ...o,
});
const ledger = (signals: LedgerRow[], over = {}) => ({ body: { signals, total: signals.length, limit: 10, offset: 0, hasMore: false, ...over } });
const isReport = (url: string) => url.startsWith('/api/performance') && !url.startsWith('/api/performance/signals');
const isLedger = (url: string) => url.startsWith('/api/performance/signals');
const serve = (r: Report | (() => Reply), l: Reply = ledger([row()])): Handler => (url) => (isReport(url) ? (typeof r === 'function' ? r() : { body: r }) : isLedger(url) ? l : undefined);

// ------------------------------------------------------------------------------------------------ the public page
describe('track record page', () => {
  it('is public, states the risk up front, and shows every outcome with the same weight', async () => {
    mockFetch(null, serve(report()));
    renderAt('/performance');
    expect(await screen.findByRole('heading', { name: 'Track record' })).toBeInTheDocument();
    await screen.findByText('Signals published');
    const warnings = () => screen.getAllByRole('note').filter((n) => /Risk warning/.test(n.textContent ?? ''));
    await waitFor(() => expect(warnings()).toHaveLength(2)); // at the top and again at the end
    expect(warnings()[0]).toHaveTextContent('does not guarantee future results');
    const totals = within(await screen.findByText('Signals published').then((e) => e.closest('dl')!));
    expect(totals.getByText('19')).toBeInTheDocument();
    const legend = within(screen.getByRole('list', { name: 'Outcomes' }));
    for (const [label, n] of [['Win', '8'], ['Loss', '5'], ['Breakeven', '1'], ['Closed, no outcome recorded', '1'], ['Open', '2'], ['Cancelled', '1'], ['Expired', '1']] as const) {
      const item = legend.getByText(label).closest('li')!;
      expect(item).toHaveTextContent(n);
    }
    // losses are listed right beside wins, at the same size
    const labels = legend.getAllByRole('listitem').map((li) => li.textContent);
    expect(labels[0]).toMatch(/Win/);
    expect(labels[1]).toMatch(/Loss/);
  });

  it('shows the win rate with its denominator once there is a real sample', async () => {
    mockFetch(null, serve(report()));
    renderAt('/performance');
    expect(await screen.findByLabelText('Win rate 57.1%')).toBeInTheDocument();
    expect(screen.getByText(/8 wins out of 14 scored signals \(wins \+ losses \+ breakevens\)/)).toBeInTheDocument();
    expect(screen.getByText(/Open, cancelled, expired and no-outcome signals are not included/)).toBeInTheDocument();
  });

  it('withholds the win rate below the minimum sample and says why, while still showing the counts', async () => {
    mockFetch(null, serve(report({ eligible: 9, win: 4, loss: 3, breakeven: 1, unscored: 0, open: 1, cancelled: 0, expired: 0, completed: 8, scored: 8, winRate: 50, sufficient: false })));
    renderAt('/performance');
    expect(await screen.findByText(/Not enough completed signals to show a win rate yet: 8 of the 10 needed/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Win rate/)).not.toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Outcomes' })).getByText('Loss').closest('li')).toHaveTextContent('3');
  });

  it('says there is no win rate when nothing has closed yet', async () => {
    mockFetch(null, serve(report({ eligible: 3, win: 0, loss: 0, breakeven: 0, unscored: 0, open: 3, cancelled: 0, expired: 0, completed: 0, scored: 0, winRate: null, sufficient: false })));
    renderAt('/performance');
    expect(await screen.findByText(/No completed signals in this selection yet/)).toBeInTheDocument();
  });

  it('explains reward-to-risk honestly: planned versus achieved, and what was left out', async () => {
    mockFetch(null, serve(report()));
    renderAt('/performance');
    expect(await screen.findByText('2.00 : 1')).toBeInTheDocument();
    expect(screen.getByText(/It is what was planned, not what was achieved/)).toBeInTheDocument();
    expect(screen.getByText('+0.83R')).toBeInTheDocument();
    expect(screen.getByText(/Based on 12 closed signals; 2 could not be stated and are left out/)).toBeInTheDocument();
    expect(screen.getByText(/assumes exits at the exact recorded prices/)).toBeInTheDocument();
  });

  it('does not show an average R until there are enough closed signals with a stated result', async () => {
    mockFetch(null, serve(report({ realizedR: { value: 1.5, n: 4, unavailable: 0 } })));
    renderAt('/performance');
    expect(await screen.findByText(/Not enough closed signals with a stated result yet \(4 of the 10 needed\)/)).toBeInTheDocument();
    expect(screen.queryByText('+1.50R')).not.toBeInTheDocument();
  });

  it('is open about data quality: no-outcome signals, corrections and inconsistent older records', async () => {
    mockFetch(null, serve(report({ unscored: 2, corrected: 3, inconsistent: 1 })));
    renderAt('/performance');
    expect(await screen.findByText(/2 closed signals have no outcome recorded, so they are shown separately and not counted as wins or losses/)).toBeInTheDocument();
    expect(screen.getByText(/3 outcomes were corrected after being recorded/)).toBeInTheDocument();
    expect(screen.getByText(/1 older record has recorded pips that do not match its result/)).toBeInTheDocument();
  });

  it('breaks results down, showing a win rate only for groups with enough signals', async () => {
    mockFetch(null, serve(report()));
    renderAt('/performance');
    const table = within(await screen.findByRole('table', { name: 'By instrument' }));
    const xau = table.getByRole('row', { name: /XAUUSD/ });
    expect(within(xau).getByText('n/a (9)')).toBeInTheDocument(); // 9 scored: below the minimum
    expect(within(table.getByRole('row', { name: /EURUSD/ })).getByText('60.0%')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'By month published' })).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'By month published' })).getByRole('rowheader', { name: /Mar 2026/ })).toBeInTheDocument();
  });

  it('has an empty state for no data at all, and a different one when filters match nothing', async () => {
    mockFetch(null, serve(report({ eligible: 0, win: 0, loss: 0, breakeven: 0, unscored: 0, open: 0, cancelled: 0, expired: 0, completed: 0, scored: 0, winRate: null })));
    renderAt('/performance');
    expect(await screen.findByText('No signals published yet')).toBeInTheDocument();
    expect(screen.getByText(/Nothing is shown until there is real data/)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Direction'), 'sell');
    expect(await screen.findByText('No signals in this selection')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('No signals published yet')).toBeInTheDocument();
  });

  it('shows an error with retry', async () => {
    let n = 0;
    mockFetch(null, serve(() => (n++ === 0 ? err(500, 'INTERNAL', 'Something went wrong') : { body: report() })));
    renderAt('/performance');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Signals published')).toBeInTheDocument();
  });

  it('sends the chosen period and filters to the server, and refuses an impossible date range without asking', async () => {
    const spy = mockFetch(null, serve(report()));
    renderAt('/performance');
    await screen.findByText('Signals published');
    await userEvent.selectOptions(screen.getByLabelText('Period'), '90d');
    await userEvent.selectOptions(screen.getByLabelText('Instrument'), 'XAUUSD');
    await userEvent.selectOptions(screen.getByLabelText('Direction'), 'buy');
    await userEvent.selectOptions(screen.getByLabelText('Access'), 'premium');
    await waitFor(() => {
      const last = calls(spy).filter((c) => isReport(c.url)).at(-1)!.url;
      expect(last).toMatch(/from=\d{4}-\d{2}-\d{2}/);
      expect(last).toContain('asset=XAUUSD');
      expect(last).toContain('direction=buy');
      expect(last).toContain('visibility=premium');
    });
    await userEvent.selectOptions(screen.getByLabelText('Period'), 'custom');
    const before = calls(spy).filter((c) => isReport(c.url)).length;
    await userEvent.type(screen.getByLabelText('From'), '2026-03-10');
    await userEvent.type(screen.getByLabelText('To (included)'), '2026-03-01');
    expect(await screen.findByText('The start date must not be after the end date.')).toBeInTheDocument();
    const after = calls(spy).filter((c) => isReport(c.url) && /from=2026-03-10&to=2026-03-01|to=2026-03-01&from=2026-03-10/.test(c.url));
    expect(after).toHaveLength(0);
    expect(calls(spy).filter((c) => isReport(c.url)).length).toBeGreaterThanOrEqual(before);
  });

  it('prints the methodology from the server: outcomes, win-rate formula, assumptions, what is not calculated and limitations', async () => {
    mockFetch(null, serve(report()));
    renderAt('/performance');
    const m = within((await screen.findByText('How these numbers are worked out')).closest('section, div')!.parentElement!);
    expect(m.getByText(/wins ÷ \(wins \+ losses \+ breakevens\)/)).toBeInTheDocument();
    expect(m.getByText('Closed with a take profit hit.')).toBeInTheDocument();
    expect(m.getByText(/no spread or slippage/)).toBeInTheDocument();
    expect(m.getByText(/not added up across instruments/)).toBeInTheDocument();
    expect(m.getByText('Outcomes are recorded by 4Hub Trading Lab staff.')).toBeInTheDocument();
    expect(m.getByText('Methodology version 1.0.')).toBeInTheDocument();
  });

  it('claims nothing it cannot support: no profit, return or guarantee language anywhere on the page', async () => {
    mockFetch(null, serve(report()));
    const { container } = renderAt('/performance');
    await screen.findByText('Signals published');
    const text = (container.textContent ?? '').toLowerCase();
    for (const banned of ['guaranteed', 'risk-free', 'risk free', 'profit of', 'total profit', 'you will earn', 'make money', 'roi', 'return of']) expect(text.includes(banned), banned).toBe(false);
  });
});

describe('the signal list on the track record page', () => {
  it('lists signals with their outcome, marks corrections, and describes premium signals without their details', async () => {
    mockFetch(null, serve(report(), ledger([
      row(), row({ id: 'r2', asset: 'EURUSD', outcome: 'loss', result: 'sl_hit', realizedR: -1, pips: -100, corrected: true }),
      row({ id: 'r3', asset: 'BTC/USD', visibility: 'premium', locked: true, outcome: 'loss', tpLevel: undefined, pips: undefined, plannedRR: undefined, realizedR: undefined }),
      row({ id: 'r4', asset: 'GBPUSD', outcome: 'open', closedAt: null }),
    ])));
    renderAt('/performance');
    const list = within(await screen.findByRole('list', { name: 'Signals' }));
    const win = list.getByText('XAUUSD').closest('li')!;
    expect(within(win).getByText('Win')).toBeInTheDocument();
    expect(win).toHaveTextContent('+2.00R');
    const loss = list.getByText('EURUSD').closest('li')!;
    expect(within(loss).getByText('Loss')).toBeInTheDocument();
    expect(within(loss).getByText('Outcome corrected')).toBeInTheDocument();
    expect(loss).toHaveTextContent('-1.00R');
    const locked = list.getByText('BTC/USD').closest('li')!;
    expect(within(locked).getByText('Loss')).toBeInTheDocument(); // a premium loss is as visible as a free win
    expect(locked).toHaveTextContent('Details are for premium members');
    expect(locked).not.toHaveTextContent(/R\b|pips/);
    expect(within(list.getByText('GBPUSD').closest('li')!).getByText('Open')).toBeInTheDocument();
  });

  it('filters by outcome and loads more', async () => {
    const spy = mockFetch(null, (url) => {
      if (isReport(url)) return { body: report() };
      if (isLedger(url)) {
        if (url.includes('outcome=loss')) return ledger([row({ id: 'l1', asset: 'LOSSONLY', outcome: 'loss' })]);
        return url.includes('offset=1') ? ledger([row({ id: 'b', asset: 'SECONDPAGE' })], { total: 2, offset: 1 }) : ledger([row({ id: 'a', asset: 'FIRSTPAGE' })], { total: 2, hasMore: true });
      }
      return undefined;
    });
    renderAt('/performance');
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('SECONDPAGE')).toBeInTheDocument();
    expect(screen.getByText('FIRSTPAGE')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'loss');
    expect(await screen.findByText('LOSSONLY')).toBeInTheDocument();
    expect(screen.queryByText('FIRSTPAGE')).not.toBeInTheDocument();
    expect(calls(spy).some((c) => isLedger(c.url) && c.url.includes('outcome=loss'))).toBe(true);
  });

  it('has empty and error states of its own', async () => {
    let n = 0;
    mockFetch(null, (url) => (isReport(url) ? { body: report() } : isLedger(url) ? (n++ === 0 ? err(500, 'INTERNAL') : ledger([])) : undefined));
    renderAt('/performance');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No signals match')).toBeInTheDocument();
  });

  it('is linked from the footer of public pages', async () => {
    mockFetch(null, () => undefined);
    renderAt('/pricing');
    await screen.findByRole('heading', { name: 'Pricing', level: 1 });
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Track record' })).toHaveAttribute('href', '/performance');
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Track record' })).toHaveAttribute('href', '/performance'); // and from the Trading menu
  });
});

// ------------------------------------------------------------------------------------------------ administrator controls
const sig = (o: Partial<FullSignal> = {}): FullSignal => ({
  id: 's1', asset: 'XAUUSD', direction: 'buy', timeframe: 'H1', status: 'active', visibility: 'free', result: null, lifecycle: 'published', createdAt: '2026-03-01T10:00:00Z', entryReachedAt: null, resultAt: null, closedAt: null,
  locked: false, updatedAt: '2026-03-01T10:00:00Z', riskLevel: 'medium', entry: 100, stopLoss: 90, takeProfits: [120, 130], tpLevel: null, pips: null, analysis: '', images: [],
  stats: { reactions: { disappointed: 0, trophy: 0, fire: 0, nervous: 0, strong: 0 }, comments: 0, views: 0 }, viewer: { reaction: null, bookmarked: false }, ...o,
});
const adminHandler = (s: () => FullSignal, extra?: Handler): Handler => (url, init) => {
  if (url === '/api/signals/s1') return { body: { signal: s(), updates: [] } };
  return extra?.(url, init);
};

describe('recording outcomes (administrators)', () => {
  it('records that entry was reached', async () => {
    let entered = false;
    const spy = mockFetch('admin', adminHandler(() => sig(entered ? { entryReachedAt: '2026-03-01T11:00:00Z', lifecycle: 'entry_reached' } : {}), (url, init) => {
      if (url === '/api/admin/signals/s1/entry-reached' && init?.method === 'POST') { entered = true; return { body: { signal: sig({ entryReachedAt: '2026-03-01T11:00:00Z' }), updates: [] } }; }
      return undefined;
    }));
    renderAt('/admin/signals/s1/edit');
    await userEvent.click(await screen.findByRole('button', { name: 'Entry reached' }));
    expect(await screen.findByText('Entry recorded.')).toBeInTheDocument();
    expect(calls(spy).find((c) => c.url.endsWith('/entry-reached'))).toMatchObject({ method: 'POST', body: {} });
    expect(screen.queryByRole('button', { name: 'Entry reached' })).not.toBeInTheDocument();
    expect(screen.getByText(/^Entry reached \d/)).toBeInTheDocument();
  });

  it('offers every outcome, including manual close and expiry, and sends the time and note when given', async () => {
    const spy = mockFetch('admin', adminHandler(() => sig(), (url, init) => (url.endsWith('/close') && init?.method === 'POST' ? { body: { signal: sig({ status: 'closed', result: 'closed_manual', closedAt: '2026-03-02T00:00:00Z' }), updates: [] } } : undefined)));
    renderAt('/admin/signals/s1/edit');
    const form = within(await screen.findByRole('form', { name: 'Close signal & record result' }));
    expect(within(form.getByLabelText('Result')).getAllByRole('option').map((o) => o.textContent)).toEqual(['TP hit', 'SL hit', 'Breakeven', 'Closed manually', 'Cancelled', 'Expired']);
    await userEvent.selectOptions(form.getByLabelText('Result'), 'closed_manual');
    expect(form.getByText(/Needed for this to count as a win or a loss/)).toBeInTheDocument();
    await userEvent.type(form.getByLabelText('Pips / points'), '35');
    await userEvent.type(form.getByLabelText(/^Note/), 'Closed ahead of news');
    fireWhen(form.getByLabelText(/When did it happen/), '2026-03-01T12:30');
    await userEvent.click(form.getByRole('button', { name: 'Close signal' }));
    expect(await screen.findByText('Signal closed.')).toBeInTheDocument();
    const sent = calls(spy).find((c) => c.url.endsWith('/close'))!.body as Record<string, unknown>;
    expect(sent).toMatchObject({ result: 'closed_manual', pips: 35, note: 'Closed ahead of news' });
    expect(new Date(sent.resultAt as string).getTime()).toBe(new Date('2026-03-01T12:30').getTime());
    expect(Object.keys(sent).sort()).toEqual(['note', 'pips', 'result', 'resultAt']); // no status, no closed time
  });

  it('does not offer cancelled or expired once entry was reached', async () => {
    mockFetch('admin', adminHandler(() => sig({ entryReachedAt: '2026-03-01T11:00:00Z' })));
    renderAt('/admin/signals/s1/edit');
    const form = within(await screen.findByRole('form', { name: 'Close signal & record result' }));
    expect(within(form.getByLabelText('Result')).getAllByRole('option').map((o) => o.textContent)).toEqual(['TP hit', 'SL hit', 'Breakeven', 'Closed manually']);
    expect(form.getByRole('note')).toHaveTextContent(/can no longer be cancelled or expired/);
  });

  it('never sends pips for a cancelled or expired signal, even if some were typed before switching result', async () => {
    const spy = mockFetch('admin', adminHandler(() => sig(), (url, init) => (url.endsWith('/close') && init?.method === 'POST' ? { body: { signal: sig({ status: 'closed', result: 'expired' }), updates: [] } } : undefined)));
    renderAt('/admin/signals/s1/edit');
    const form = within(await screen.findByRole('form', { name: 'Close signal & record result' }));
    await userEvent.type(form.getByLabelText('Pips / points'), '25');
    await userEvent.selectOptions(form.getByLabelText('Result'), 'expired');
    expect(form.queryByLabelText('Pips / points')).not.toBeInTheDocument();
    await userEvent.click(form.getByRole('button', { name: 'Close signal' }));
    await screen.findByText('Signal closed.');
    expect(calls(spy).find((c) => c.url.endsWith('/close'))!.body).toEqual({ result: 'expired' });
  });

  it('refuses contradictory outcomes before sending anything', async () => {
    const spy = mockFetch('admin', adminHandler(() => sig()));
    renderAt('/admin/signals/s1/edit');
    const form = within(await screen.findByRole('form', { name: 'Close signal & record result' }));
    await userEvent.type(form.getByLabelText('Pips / points'), '-20');
    await userEvent.click(form.getByRole('button', { name: 'Close signal' })); // TP hit with negative pips
    expect(await screen.findByText('A take profit hit cannot have negative pips')).toBeInTheDocument();
    await userEvent.selectOptions(form.getByLabelText('Result'), 'sl_hit');
    await userEvent.clear(form.getByLabelText('Pips / points'));
    await userEvent.type(form.getByLabelText('Pips / points'), '20');
    await userEvent.click(form.getByRole('button', { name: 'Close signal' }));
    expect(await screen.findByText('A stop loss hit cannot have positive pips')).toBeInTheDocument();
    expect(calls(spy).filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('shows the server\'s reason when an outcome is refused', async () => {
    mockFetch('admin', adminHandler(() => sig(), (url, init) => (url.endsWith('/close') && init?.method === 'POST' ? err(400, 'BAD_REQUEST', 'The stop loss is at or beyond the entry price, so hitting it is not a loss.') : undefined)));
    renderAt('/admin/signals/s1/edit');
    const form = within(await screen.findByRole('form', { name: 'Close signal & record result' }));
    await userEvent.selectOptions(form.getByLabelText('Result'), 'sl_hit');
    await userEvent.click(form.getByRole('button', { name: 'Close signal' }));
    expect(await screen.findByText(/not a loss/)).toBeInTheDocument();
  });

  it('corrects a closed signal only with a reason, prefilled with the recorded outcome, and says the correction is public', async () => {
    const closed = sig({ status: 'closed', result: 'tp_hit', tpLevel: 1, pips: 40, lifecycle: 'tp_hit', closedAt: '2026-03-02T00:00:00Z' });
    const spy = mockFetch('admin', adminHandler(() => closed, (url, init) => (url.endsWith('/correct-outcome') && init?.method === 'POST' ? { body: { signal: sig({ ...closed, result: 'sl_hit', tpLevel: null, pips: -30 }), updates: [] } } : undefined)));
    renderAt('/admin/signals/s1/edit');
    expect(screen.queryByRole('form', { name: 'Close signal & record result' })).not.toBeInTheDocument();
    const form = within(await screen.findByRole('form', { name: 'Correct recorded outcome' }));
    expect(screen.getByText(/added to the signal's public history/)).toBeInTheDocument();
    expect(form.getByLabelText('Result')).toHaveValue('tp_hit');
    expect(form.getByLabelText('Pips / points')).toHaveValue('40');
    await userEvent.selectOptions(form.getByLabelText('Result'), 'sl_hit');
    await userEvent.clear(form.getByLabelText('Pips / points'));
    await userEvent.type(form.getByLabelText('Pips / points'), '-30');
    await userEvent.click(form.getByRole('button', { name: 'Save correction' }));
    expect(await screen.findByText('Give a short reason (at least 3 characters)')).toBeInTheDocument();
    expect(calls(spy).filter((c) => c.method === 'POST')).toEqual([]);
    await userEvent.type(form.getByLabelText(/^Reason for the correction/), 'Stop was hit first');
    await userEvent.click(form.getByRole('button', { name: 'Save correction' }));
    expect(await screen.findByText('Outcome corrected.')).toBeInTheDocument();
    expect(calls(spy).find((c) => c.url.endsWith('/correct-outcome'))!.body).toEqual({ result: 'sl_hit', pips: -30, reason: 'Stop was hit first' });
  });

  it('is not available to non-administrators', async () => {
    const spy = mockFetch('free', adminHandler(() => sig()));
    renderAt('/admin/signals/s1/edit');
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Close signal & record result' })).not.toBeInTheDocument());
    expect(calls(spy).some((c) => c.url.includes('/admin/signals'))).toBe(false);
  });
});

/** Sets a datetime-local input (user-event cannot type into one reliably). */
function fireWhen(el: HTMLElement, value: string) {
  const input = el as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
