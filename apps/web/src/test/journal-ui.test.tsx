import '@testing-library/jest-dom/vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, mockApi, renderApp, type Call } from './mockApi';

afterEach(() => { vi.unstubAllGlobals(); });

const MT5_OFF = { available: false, provider: null, reason: 'MT5 account connection is not available yet. Nothing is imported automatically.', requirements: ['An approved MT5 data provider', 'Credentials held only on the server'] };
const METHOD = { version: 1, period: 'Trades are counted in the period in which they were CLOSED (UTC dates).', winRate: 'Win rate = wins / (wins + losses).' };
const overview = (over: Record<string, unknown> = {}) => ({
  range: { from: null, to: null, accountId: null, by: 'day' }, metrics: [], openTrades: 0, recentTrades: [], goals: [], recentEntries: [], status: { mt5: MT5_OFF, accounts: [] }, methodology: METHOD, ...over,
});
const USD = {
  currency: 'USD', trades: 4, wins: 2, losses: 1, breakeven: 1, winRate: 2 / 3, grossProfitMinor: 2600, costsMinor: -550, realizedMinor: 2050, averageWinMinor: 1825, averageLossMinor: -1600,
  profitFactor: 2.28, bestMinor: 2800, worstMinor: -1600, averageDurationSeconds: 9000, activity: [{ period: '2026-03-02', trades: 3, netMinor: 3650 }, { period: '2026-03-03', trades: 1, netMinor: -1600 }],
};
const TRADE = { id: 't1', accountId: 'a1', symbol: 'EURUSD', direction: 'buy', volume: 0.1, openedAt: '2026-03-02T09:00:00Z', closedAt: '2026-03-02T11:30:00Z', entryPrice: 1.1, exitPrice: 1.102, stopLoss: 1.098, takeProfit: 1.103,
  profitMinor: 2000, commissionMinor: -100, swapMinor: 0, feeMinor: 0, netMinor: 1900, currency: 'USD', durationSeconds: 9000 };
const GOAL = { id: 'g1', title: 'Weekly review', description: '', unit: 'reviews', targetValue: 4, currentValue: 1, progress: 0.25, startDate: '2026-03-01', endDate: null, status: 'active', reflection: '' };
const ENTRY = { id: 'e1', kind: 'general', tradeId: null, periodStart: null, periodEnd: null, title: 'Friday review', strategy: '', reason: '', emotionBefore: null, emotionAfter: null, wentWell: '', wentWrong: '', lessons: 'Wait for the close', improve: '', notes: 'Stuck to the plan', createdAt: '2026-03-06T10:00:00Z', updatedAt: '2026-03-06T10:00:00Z' };

const post = (calls: Call[], path: string, method = 'POST') => calls.filter((c) => c.path === path && c.method === method);

describe('journal overview', () => {
  it('is honest when no account is connected: says so, shows no figures, and still offers notes and goals', async () => {
    mockApi((c) => (c.path === '/journal/overview' ? overview() : undefined));
    renderApp('/journal');
    expect(await screen.findByRole('heading', { name: 'No closed trades to show' })).toBeInTheDocument();
    expect(screen.getByText('MT5 not connected')).toBeInTheDocument();
    expect(screen.getByText(/not available yet\. Nothing is imported automatically/)).toBeInTheDocument();
    expect(screen.queryByText('Realized P&L')).not.toBeInTheDocument(); // nothing invented
    expect(screen.queryByText('Win rate')).not.toBeInTheDocument();
    const main = within(screen.getByRole('main'));
    expect(main.getAllByRole('link', { name: 'Write Journal Entry' })[0]).toHaveAttribute('href', '/journal/entries/new');
    expect(main.getByText(/Deposits, withdrawals, account balance and equity are not part of these figures/)).toBeInTheDocument();
  });

  it('shows the section tabs and marks the current one', async () => {
    mockApi((c) => (c.path === '/journal/overview' ? overview() : undefined));
    renderApp('/journal');
    const tabs = within(await screen.findByRole('navigation', { name: 'Journal sections' }));
    expect(tabs.getAllByRole('link').map((a) => a.textContent)).toEqual(['Overview', 'Calendar', 'Trade history', 'Journal entries', 'Goals', 'MT5 accounts']);
    expect(tabs.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows the server\'s figures with their definitions: signed P&L, costs apart, win rate, profit factor, per currency', async () => {
    mockApi((c) => (c.path === '/journal/overview' ? overview({ metrics: [USD, { ...USD, currency: 'EUR', realizedMinor: 700, trades: 1, wins: 1, losses: 0, breakeven: 0, winRate: 1, profitFactor: null, averageLossMinor: null, costsMinor: 0, activity: [] }], recentTrades: [TRADE], goals: [GOAL], recentEntries: [ENTRY] }) : undefined));
    renderApp('/journal');
    const usd = within(await screen.findByRole('region', { name: /Performance \(USD\)/ }).catch(() => screen.getByText('Performance (USD)').closest('section, div.card, article')!) as HTMLElement);
    expect(usd.getByText('+$20.50')).toBeInTheDocument(); // realized, after costs
    expect(usd.getByText('2 won · 1 lost · 1 break-even')).toBeInTheDocument();
    expect(usd.getByText('66.7%')).toBeInTheDocument();
    expect(usd.getByText('Wins ÷ (wins + losses)')).toBeInTheDocument();
    expect(usd.getByText('$5.50')).toBeInTheDocument(); // costs, shown separately and unsigned
    expect(usd.getByText('2.28')).toBeInTheDocument();
    expect(screen.getByText('Performance (EUR)')).toBeInTheDocument(); // never merged into USD
    expect(screen.getByText(/Needs both a win and a loss/)).toBeInTheDocument(); // a ratio the data cannot support is withheld, with the reason
    expect(screen.getByRole('list', { name: 'Net result by day in USD' })).toBeInTheDocument();
    expect(screen.getByText('2026-03-03: 1 trade, -$16')).toBeInTheDocument(); // the chart's text equivalent
    expect(screen.getByText('+$19')).toBeInTheDocument(); // recent trade, net of fees
    expect(screen.getByRole('progressbar', { name: 'Weekly review progress' })).toHaveAttribute('aria-valuenow', '25');
    expect(screen.getByRole('link', { name: 'Friday review' })).toHaveAttribute('href', '/journal/entries/e1');
    await userEvent.click(screen.getByText('How these figures are calculated'));
    expect(screen.getByText(/Win rate = wins \/ \(wins \+ losses\)/)).toBeInTheDocument();
  });

  it('passes the date range and grouping to the server, and offers an account filter only when there are accounts', async () => {
    const calls = mockApi((c) => (c.path === '/journal/overview' ? overview({ status: { mt5: MT5_OFF, accounts: [{ id: 'a1', label: 'Demo', provider: 'x', status: 'connected' }] } }) : undefined));
    renderApp('/journal?from=2026-03-01&to=2026-03-31&by=week');
    await screen.findByLabelText('Account');
    expect(calls.find((c) => c.path === '/journal/overview')!.url).toContain('from=2026-03-01&to=2026-03-31&by=week');
    await userEvent.selectOptions(screen.getByLabelText('Account'), 'a1');
    await waitFor(() => expect(calls.some((c) => c.url.includes('accountId=a1'))).toBe(true));
  });

  it('shows an error with retry if the journal cannot load', async () => {
    mockApi((c) => (c.path === '/journal/overview' ? apiError(500, 'INTERNAL', 'Boom') : undefined));
    renderApp('/journal');
    expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});

describe('trade history', () => {
  it('lists imported trades with their fields, and links a note to a trade', async () => {
    mockApi((c) => (c.path === '/journal/trades' ? { trades: [TRADE], total: 1, hasMore: false } : undefined));
    renderApp('/journal/trades');
    const row = within(await screen.findByRole('row', { name: /EURUSD/ }));
    expect(row.getByText('Buy')).toBeInTheDocument();
    expect(row.getByText('1.098')).toBeInTheDocument();
    expect(row.getByText('+$19')).toBeInTheDocument();
    expect(row.getByText('2h 30m')).toBeInTheDocument();
    expect(row.getByRole('link', { name: 'Add note' })).toHaveAttribute('href', '/journal/entries/new?tradeId=t1');
  });
  it('says plainly there are none when nothing was imported', async () => {
    mockApi((c) => (c.path === '/journal/trades' ? { trades: [], total: 0, hasMore: false } : undefined));
    renderApp('/journal/trades');
    expect(await screen.findByText(/None have been imported/)).toBeInTheDocument();
  });
  it('loads more pages', async () => {
    const calls = mockApi((c) => (c.path === '/journal/trades' ? (c.url.includes('offset=') ? { trades: [{ ...TRADE, id: 't2', symbol: 'GBPUSD' }], total: 2, hasMore: false } : { trades: [TRADE], total: 2, hasMore: true }) : undefined));
    renderApp('/journal/trades');
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('row', { name: /GBPUSD/ })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /EURUSD/ })).toBeInTheDocument();
    expect(calls.filter((c) => c.path === '/journal/trades')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });
});

describe('journal entries', () => {
  it('lists entries and filters by kind', async () => {
    const calls = mockApi((c) => (c.path === '/journal/entries' ? { entries: [ENTRY], total: 1 } : undefined));
    renderApp('/journal/entries');
    expect(await screen.findByRole('link', { name: 'Friday review' })).toHaveAttribute('href', '/journal/entries/e1');
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'day');
    await waitFor(() => expect(calls.some((c) => c.url.includes('kind=day'))).toBe(true));
  });

  it('writes a general entry with the reflection fields and returns to the list', async () => {
    const calls = mockApi((c) => (c.path === '/journal/entries' ? (c.method === 'POST' ? { status: 201, body: { entry: ENTRY } } : { entries: [ENTRY], total: 1 }) : undefined));
    renderApp('/journal/entries/new');
    await userEvent.type(await screen.findByLabelText('Strategy used'), 'Breakout');
    await userEvent.selectOptions(screen.getByLabelText('How did you feel before?'), 'calm');
    await userEvent.selectOptions(screen.getByLabelText('How did you feel after?'), 'frustrated');
    await userEvent.type(screen.getByLabelText('What went wrong'), 'Moved my stop');
    await userEvent.type(screen.getByLabelText('Lessons learned'), 'Leave the stop');
    await userEvent.type(screen.getByLabelText('What to improve next time'), 'Write the plan first');
    await userEvent.click(screen.getByRole('button', { name: 'Save entry' }));
    await waitFor(() => expect(post(calls, '/journal/entries')).toHaveLength(1));
    expect(post(calls, '/journal/entries')[0]!.body).toMatchObject({ kind: 'general', strategy: 'Breakout', emotionBefore: 'calm', emotionAfter: 'frustrated', wentWrong: 'Moved my stop', lessons: 'Leave the stop', improve: 'Write the plan first', tradeId: null });
    expect(await screen.findByRole('heading', { name: 'Trading journal', level: 1 })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Friday review' })).toBeInTheDocument();
  });

  it('asks for the day on a day entry, and shows the server\'s validation message', async () => {
    mockApi((c) => (c.path === '/journal/entries' && c.method === 'POST' ? apiError(400, 'BAD_REQUEST', 'Validation failed', { notes: 'Write something first' }) : undefined));
    renderApp('/journal/entries/new');
    await userEvent.selectOptions(await screen.findByLabelText('This entry is about'), 'day');
    expect(screen.getByLabelText('Day')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save entry' }));
    expect(await screen.findByText('Write something first')).toBeInTheDocument();
  });

  it('cannot write a trade entry when there are no imported trades, and says why', async () => {
    mockApi((c) => (c.path === '/journal/trades' ? { trades: [], total: 0, hasMore: false } : undefined));
    renderApp('/journal/entries/new?tradeId=t1');
    expect(await screen.findByText(/no imported trades yet/i)).toBeInTheDocument();
  });

  it('edits and deletes an entry (delete needs a second click)', async () => {
    const calls = mockApi((c) => (c.path === '/journal/entries/e1' ? (c.method === 'GET' ? { entry: ENTRY } : c.method === 'DELETE' ? { status: 204, body: null } : { entry: ENTRY }) : c.path === '/journal/entries' ? { entries: [], total: 0 } : undefined));
    renderApp('/journal/entries/e1');
    const lessons = await screen.findByLabelText('Lessons learned');
    expect(lessons).toHaveValue('Wait for the close');
    expect(screen.getByLabelText('This entry is about')).toBeDisabled(); // the kind of an entry does not change
    await userEvent.clear(lessons);
    await userEvent.type(lessons, 'Wait for two closes');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(post(calls, '/journal/entries/e1', 'PATCH')).toHaveLength(1));
    expect(post(calls, '/journal/entries/e1', 'PATCH')[0]!.body).toMatchObject({ lessons: 'Wait for two closes' });

    renderApp('/journal/entries/e1');
    await userEvent.click((await screen.findAllByRole('button', { name: 'Delete' }))[0]!);
    expect(post(calls, '/journal/entries/e1', 'DELETE')).toHaveLength(0); // not yet
    await userEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(post(calls, '/journal/entries/e1', 'DELETE')).toHaveLength(1));
  });

  it('shows "not found" for an entry that is not the member\'s', async () => {
    mockApi((c) => (c.path.startsWith('/journal/entries/') ? apiError(404, 'NOT_FOUND', 'Entry not found') : undefined));
    renderApp('/journal/entries/00000000-0000-4000-8000-000000000000');
    expect(await screen.findByText(/not found|doesn.t exist|could not find/i)).toBeInTheDocument();
  });
});

describe('journal goals', () => {
  it('creates a goal without any profit prompt, and shows the process-focused guidance', async () => {
    const calls = mockApi((c) => (c.path === '/journal/goals' ? (c.method === 'POST' ? { status: 201, body: { goal: GOAL } } : { goals: [] }) : undefined));
    renderApp('/journal/goals');
    await userEvent.click(await screen.findByRole('button', { name: 'New goal' }));
    expect(screen.getByText(/A profit target can push you into taking more risk/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Goal'), 'Review every Friday');
    await userEvent.type(screen.getByLabelText('Target (optional)'), '4');
    await userEvent.type(screen.getByLabelText('Unit'), 'reviews');
    await userEvent.click(screen.getByRole('button', { name: 'Save goal' }));
    await waitFor(() => expect(post(calls, '/journal/goals')).toHaveLength(1));
    expect(post(calls, '/journal/goals')[0]!.body).toMatchObject({ title: 'Review every Friday', targetValue: 4, unit: 'reviews', endDate: null });
  });

  it('rejects a bad target on the form before calling the server', async () => {
    const calls = mockApi((c) => (c.path === '/journal/goals' ? { goals: [] } : undefined));
    renderApp('/journal/goals');
    await userEvent.click(await screen.findByRole('button', { name: 'New goal' }));
    await userEvent.type(screen.getByLabelText('Goal'), 'x');
    await userEvent.type(screen.getByLabelText('Target (optional)'), '-3');
    await userEvent.click(screen.getByRole('button', { name: 'Save goal' }));
    expect(await screen.findByText('The target must be a number above zero')).toBeInTheDocument();
    expect(post(calls, '/journal/goals')).toHaveLength(0);
  });

  it('records progress and a status change, and loads the history on demand', async () => {
    const calls = mockApi((c) => {
      if (c.path === '/journal/goals') return { goals: [GOAL] };
      if (c.path === '/journal/goals/g1/progress') return { status: 201, body: { goal: { ...GOAL, currentValue: 3, progress: 0.75 }, updates: [{ id: 'u1', value: 3, note: 'Week 3', createdAt: '2026-03-20T10:00:00Z' }] } };
      if (c.path === '/journal/goals/g1' && c.method === 'GET') return { goal: GOAL, updates: [{ id: 'u0', value: 1, note: 'Week 1', createdAt: '2026-03-06T10:00:00Z' }] };
      return undefined;
    });
    renderApp('/journal/goals');
    const progress = within(await screen.findByRole('form', { name: 'Update progress for Weekly review' }));
    await userEvent.clear(progress.getByLabelText(/Progress/));
    await userEvent.type(progress.getByLabelText(/Progress/), '3');
    await userEvent.click(progress.getByRole('button', { name: 'Update progress' }));
    await waitFor(() => expect(post(calls, '/journal/goals/g1/progress')).toHaveLength(1));
    expect(post(calls, '/journal/goals/g1/progress')[0]!.body).toMatchObject({ value: 3 });
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'achieved');
    await waitFor(() => expect(post(calls, '/journal/goals/g1', 'PATCH')[0]?.body).toEqual({ status: 'achieved' }));
    await userEvent.click(screen.getByText('Progress history'));
    expect(await screen.findByText(/Week 1/)).toBeInTheDocument();
  });
});

describe('MT5 accounts page', () => {
  it('is an honest "not available yet" page: read-only promise, no credentials form, what is needed', async () => {
    mockApi((c) => (c.path === '/journal/status' ? { mt5: MT5_OFF, accounts: [] } : undefined));
    renderApp('/journal/accounts');
    expect(await screen.findByText('Not available yet')).toBeInTheDocument();
    expect(screen.getByText(/read-only/)).toBeInTheDocument();
    expect(screen.getByText(/never ask for your broker password or a one-time code/)).toBeInTheDocument();
    expect(screen.getByText('No account is connected. Your journal notes and goals work without one.')).toBeInTheDocument();
    expect(screen.queryByLabelText(/password|login|server|investor/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /connect/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByText('What is needed to switch this on'));
    expect(screen.getByText('An approved MT5 data provider')).toBeInTheDocument();
  });

  it('shows an existing account\'s true status and lets the member disconnect it', async () => {
    const calls = mockApi((c) => {
      if (c.path === '/journal/status') return { mt5: MT5_OFF, accounts: [{ id: 'a1', provider: 'p', label: 'Demo', status: 'error', lastSyncedAt: null, lastSyncStatus: 'error', lastSyncError: 'Provider timeout', consentedAt: '2026-03-01', currency: 'USD', timezone: null }] };
      if (c.path === '/journal/accounts/a1') return { account: {} };
      return undefined;
    });
    renderApp('/journal/accounts');
    expect(await screen.findByText(/never synced/)).toBeInTheDocument();
    expect(screen.getByText(/Provider timeout/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(post(calls, '/journal/accounts/a1', 'DELETE')).toHaveLength(1));
    expect(await screen.findByText(/notes and imported history are kept/)).toBeInTheDocument();
  });
});

describe('journal access', () => {
  it('sends a visitor to sign in', async () => {
    mockApi(() => undefined, null);
    renderApp('/journal');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
  });
  it('appears in the dashboard sidebar for members', async () => {
    mockApi((c) => (c.path === '/journal/overview' ? overview() : undefined));
    renderApp('/journal');
    const nav = within(await screen.findByRole('navigation', { name: 'Dashboard' }));
    expect(nav.getByRole('link', { name: 'Trading journal' })).toHaveAttribute('href', '/journal');
    expect(nav.getByRole('link', { name: 'Trading journal' })).toHaveClass('active');
  });
});
