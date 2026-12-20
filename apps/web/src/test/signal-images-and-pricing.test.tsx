import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReactionBar } from '../components/signals/Reactions';
import { SignalForm } from '../components/signals/SignalForm';
import { MAX_IMAGE_MB } from '../components/signals/ImageUpload';
import { bestValuePlan, cheaperPerDayPercent, durationLabel, saveVsMonthly, type Plan } from '../lib/billing';
import { REACTIONS, type Stats } from '../lib/signals';
import { USER, mockApi, renderApp } from './mockApi';

const png = (name = 'chart.png', type = 'image/png', size = 3) => new File([new Uint8Array(size)], name, { type });
let created: string[]; let revoked: string[];
beforeEach(() => {
  created = []; revoked = [];
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: vi.fn(() => { const u = `blob:test/${created.length}`; created.push(u); return u; }),
    revokeObjectURL: vi.fn((u: string) => { revoked.push(u); }),
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

const fill = async () => {
  await userEvent.type(screen.getByLabelText('Asset'), 'xauusd');
  await userEvent.type(screen.getByLabelText('Entry'), '2350');
  await userEvent.type(screen.getByLabelText('Stop loss'), '2340');
  await userEvent.type(screen.getByLabelText('TP1'), '2370');
};
const fileInput = () => screen.getByLabelText(/chart image/i) as HTMLInputElement;

describe('publishing needs a chart image', () => {
  it('blocks publishing without one, explains why, and does not call the server', async () => {
    const onSubmit = vi.fn();
    render(<SignalForm submitLabel="Publish" allowFiles onSubmit={onSubmit} />);
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Add a chart image before publishing this signal')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('previews the image straight away, then publishes with it', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<SignalForm submitLabel="Publish" allowFiles onSubmit={onSubmit} />);
    await fill();
    await userEvent.upload(fileInput(), png());
    expect(await screen.findByRole('img', { name: 'Selected chart 1' })).toHaveAttribute('src', 'blob:test/0');
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![2]).toHaveLength(1);
  });

  it('removes and replaces images, releasing each preview URL it no longer needs', async () => {
    render(<SignalForm submitLabel="Publish" allowFiles onSubmit={vi.fn()} />);
    await userEvent.upload(fileInput(), [png('a.png'), png('b.png')]);
    expect(await screen.findAllByRole('img', { name: /Selected chart/ })).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Remove chart 1' }));
    await waitFor(() => expect(revoked).toContain('blob:test/0'));
    expect(screen.getAllByRole('img', { name: /Selected chart/ })).toHaveLength(1);
    const replace = screen.getByText('Replace chart 1').closest('label')!.querySelector('input')!;
    await userEvent.upload(replace, png('c.png', 'image/jpeg'));
    await waitFor(() => expect(revoked).toContain('blob:test/1')); // the replaced image's preview is released
    expect(screen.getAllByRole('img', { name: /Selected chart/ })).toHaveLength(1);
    expect(created).toHaveLength(3); // one URL per file, not one per re-render
  });

  it('releases every preview when the form goes away', async () => {
    const { unmount } = render(<SignalForm submitLabel="Publish" allowFiles onSubmit={vi.fn()} />);
    await userEvent.upload(fileInput(), png());
    await screen.findByRole('img', { name: 'Selected chart 1' });
    unmount();
    expect(revoked).toEqual(['blob:test/0']);
  });

  it('rejects unsupported types and oversized files with a clear message, and keeps the good ones', async () => {
    render(<SignalForm submitLabel="Publish" allowFiles onSubmit={vi.fn()} />);
    fireEvent.change(fileInput(), { target: { files: [png('notes.gif', 'image/gif'), png('huge.png', 'image/png', MAX_IMAGE_MB * 1024 * 1024 + 1), png('ok.webp', 'image/webp')] } });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('notes.gif is not a PNG, JPEG or WebP image');
    expect(alert).toHaveTextContent(`huge.png is larger than ${MAX_IMAGE_MB} MB`);
    expect(screen.getAllByRole('img', { name: /Selected chart/ })).toHaveLength(1);
  });

  it('accepts at most five images', async () => {
    render(<SignalForm submitLabel="Publish" allowFiles onSubmit={vi.fn()} />);
    await userEvent.upload(fileInput(), Array.from({ length: 6 }, (_, i) => png(`${i}.png`)));
    expect(await screen.findByRole('alert')).toHaveTextContent('up to 5 images');
    expect(screen.getAllByRole('img', { name: /Selected chart/ })).toHaveLength(5);
  });

  it('takes a pasted screenshot', async () => {
    render(<SignalForm submitLabel="Publish" allowFiles onSubmit={vi.fn()} />);
    fireEvent.paste(screen.getByLabelText('Asset'), { clipboardData: { files: [png('clip.png')] } });
    expect(await screen.findByRole('img', { name: 'Selected chart 1' })).toBeInTheDocument();
  });

  it('does not ask for an image when editing an existing signal (older signals may have none)', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const initial = { id: 's1', asset: 'EURUSD', direction: 'buy', timeframe: 'H1', entry: 1.1, stopLoss: 1.09, takeProfits: [1.12], riskLevel: 'low', analysis: '', teaser: '', visibility: 'free' };
    render(<SignalForm initial={initial as never} submitLabel="Save changes" onSubmit={onSubmit} />);
    expect(screen.queryByLabelText(/chart image/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
  });

  it('sends ONE multipart request containing the signal and the image', async () => {
    const calls = mockApi((c) => (c.path === '/admin/signals' && c.method === 'POST' ? { signal: { id: 's9' }, updates: [] } : undefined), USER({ role: 'admin' }));
    renderApp('/admin/signals/new');
    await screen.findByRole('heading', { name: 'New signal' });
    await fill();
    await userEvent.upload(fileInput(), png('xau.png'));
    await userEvent.click(screen.getByRole('button', { name: 'Publish signal' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/admin/signals' && c.method === 'POST')).toBe(true));
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(1); // no second "upload the screenshots" request
    const fd = posts[0]!.body as FormData;
    expect(JSON.parse(String(fd.get('data')))).toMatchObject({ asset: 'XAUUSD', entry: 2350, stopLoss: 2340, takeProfit1: 2370 });
    expect((fd.get('image') as File).name).toBe('xau.png');
  });
});

describe('reactions', () => {
  const stats: Stats = { reactions: { disappointed: 0, trophy: 3, fire: 1, nervous: 0, strong: 2 }, comments: 0, views: 0 };
  it('offers exactly the five reactions, each with a name, a tooltip and a count', () => {
    render(<ReactionBar stats={stats} mine="fire" onPick={vi.fn()} />);
    const group = within(screen.getByRole('group', { name: /your reaction/i }));
    expect(group.getAllByRole('button')).toHaveLength(5);
    expect(REACTIONS.map((r) => r.emoji)).toEqual(['😢', '🏆', '🔥', '😬', '💪']);
    expect(group.getByRole('button', { name: 'Target achieved: 3 reactions' })).toHaveAttribute('title', expect.stringMatching(/celebration/i));
    expect(group.getByRole('button', { name: 'Strong setup: 1 reaction, your reaction' })).toHaveAttribute('aria-pressed', 'true');
    expect(group.getByRole('button', { name: 'Nervous: 0 reactions' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(/opinions, not results/i)).toBeInTheDocument();
  });
  it('reports the choice, and is switched off for visitors', async () => {
    const onPick = vi.fn();
    const { rerender } = render(<ReactionBar stats={stats} mine={null} onPick={onPick} />);
    await userEvent.click(screen.getByRole('button', { name: /Nervous/ }));
    expect(onPick).toHaveBeenCalledWith('nervous');
    rerender(<ReactionBar stats={stats} mine={null} disabled onPick={onPick} />);
    expect(screen.getByRole('button', { name: /Nervous/ })).toBeDisabled();
  });
});

describe('daily / weekly / monthly pricing', () => {
  const plan = (code: string, days: number | null, priceMinor: number, over: Partial<Plan> = {}): Plan => ({
    id: code, code, name: code === 'free' ? 'Free' : `Premium ${code.split('_')[1]![0]!.toUpperCase()}${code.split('_')[1]!.slice(1)}`, description: '', tier: code === 'free' ? 'free' : 'premium',
    priceMinor, currency: 'KES', durationDays: days, features: ['Premium signals'], isActive: true, sortOrder: 0, ...over,
  });
  const DAILY = plan('premium_daily', 1, 20000); const WEEKLY = plan('premium_weekly', 7, 70000); const MONTHLY = plan('premium_monthly', 30, 150000);
  const server = (plans: Plan[]) => mockApi((c) => (c.path === '/billing/plans' ? { plans: [plan('free', null, 0), ...plans], providers: [] } : undefined), null);

  it('shows the three plans, shortest first, with the server\'s prices, and recommends monthly', async () => {
    server([MONTHLY, DAILY, WEEKLY]);
    renderApp('/pricing');
    const list = within(await screen.findByRole('list', { name: 'Premium plans' }));
    expect(list.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Premium Daily', 'Premium Weekly', 'Premium Monthly']);
    expect(screen.getByTestId('price-premium_daily')).toHaveTextContent('200');
    expect(screen.getByTestId('price-premium_weekly')).toHaveTextContent('700');
    expect(screen.getByTestId('price-premium_monthly')).toHaveTextContent('1,500');
    expect(screen.getAllByText('Best value')).toHaveLength(1);
    expect(within(screen.getByTestId('price-premium_monthly').closest('.plan')!.parentElement!).getByText('Best value')).toBeInTheDocument();
    expect(list.getByRole('link', { name: 'Choose Daily' })).toHaveAttribute('href', '/checkout/premium_daily');
    expect(list.getByRole('link', { name: 'Choose Weekly' })).toHaveAttribute('href', '/checkout/premium_weekly');
    expect(list.getByRole('link', { name: 'Choose Monthly' })).toHaveAttribute('href', '/checkout/premium_monthly');
  });

  it('explains the value with figures worked out from those prices, not typed in', async () => {
    server([DAILY, WEEKLY, MONTHLY]);
    renderApp('/pricing');
    await screen.findByRole('list', { name: 'Premium plans' });
    // per day: daily 200, weekly 100, monthly 50  ->  75% and 50% cheaper per day
    expect(screen.getByText(/75% cheaper per day than Daily/)).toBeInTheDocument();
    expect(screen.getByText(/50% cheaper per day than Weekly/)).toBeInTheDocument();
    expect(screen.getByText(/costs KES 50 per day/)).toBeInTheDocument();
  });

  it('follows a price change: if monthly stops being the cheapest per day, the claim disappears', async () => {
    server([DAILY, WEEKLY, { ...MONTHLY, priceMinor: 300000 }]); // 100/day: no better than weekly
    renderApp('/pricing');
    await screen.findByRole('list', { name: 'Premium plans' });
    expect(screen.queryByText('Best value')).not.toBeInTheDocument();
    expect(screen.queryByText(/cheaper per day/)).not.toBeInTheDocument();
    expect(screen.getByTestId('price-premium_monthly')).toHaveTextContent('3,000');
  });

  it('keeps longer terms visible, with their saving against the monthly price, and skips inactive plans', async () => {
    const QUARTERLY = plan('premium_quarterly', 90, 390000);
    server([DAILY, WEEKLY, MONTHLY, QUARTERLY, plan('premium_old', 365, 1, { isActive: false })]);
    renderApp('/pricing');
    expect(await screen.findByRole('heading', { name: 'Longer terms' })).toBeInTheDocument();
    expect(screen.getByText('Save 13%')).toBeInTheDocument(); // 1,300/month vs 1,500
    expect(screen.queryByText('Premium Old')).not.toBeInTheDocument();
  });

  it('computes best value, savings and labels correctly (pure helpers)', () => {
    expect(bestValuePlan([DAILY, WEEKLY, MONTHLY])?.code).toBe('premium_monthly');
    expect(bestValuePlan([MONTHLY])).toBeNull(); // nothing shorter to compare with: no claim
    expect(bestValuePlan([DAILY, { ...MONTHLY, priceMinor: 600000 }])).toBeNull();
    expect(cheaperPerDayPercent(MONTHLY, DAILY)).toBe(75);
    expect(saveVsMonthly(plan('premium_quarterly', 90, 390000), MONTHLY)).toBe(13);
    expect(saveVsMonthly(MONTHLY, MONTHLY)).toBe(0);
    expect([1, 7, 30, 90, 365].map(durationLabel)).toEqual(['day', 'week', 'month', '3 months', 'year']);
  });
});

// keep the router import used by components that need it in isolation
void MemoryRouter;
