import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { SignalCard } from '../components/signals/parts';
import type { Signal } from '../lib/signals';

vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
const signal = {
  id: 's1', asset: 'XAUUSD', direction: 'sell', timeframe: 'H1', status: 'active', visibility: 'free', result: null, locked: false, createdAt: '2026-01-01T00:00:00Z',
  entry: 1, stopLoss: 2, takeProfits: [0.5], riskLevel: 'medium', analysis: null, pips: null, tpLevel: null, entryReachedAt: null,
  images: [{ id: 'a', url: '/api/signals/s1/images/a' }, { id: 'b', url: '/api/signals/s1/images/b' }],
  stats: { reactions: {}, comments: 0, views: 0 }, viewer: { reaction: null, bookmarked: false },
} as unknown as Signal;
const show = (s: Signal) => render(<MemoryRouter><SignalCard signal={s} /></MemoryRouter>);

describe('signal screenshot', () => {
  it('is shown on the card and opens full size', () => {
    show(signal);
    const img = screen.getByRole('img', { name: 'XAUUSD chart' });
    expect(img.closest('a')).toHaveAttribute('href', '/api/signals/s1/images/a');
    expect(screen.getByText(/1 more on the signal page/)).toBeInTheDocument();
  });
  it('says so when the file cannot be loaded', () => {
    show(signal);
    fireEvent.error(screen.getByRole('img', { name: 'XAUUSD chart' }));
    expect(screen.getByText('The chart screenshot could not be loaded.')).toBeInTheDocument();
  });
  it('is never shown for a locked premium signal', () => {
    show({ ...signal, locked: true, teaser: 'x' } as unknown as Signal);
    expect(screen.queryByRole('img', { name: 'XAUUSD chart' })).not.toBeInTheDocument();
  });
});
