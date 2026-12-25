import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import Calendar from '../pages/journal/Calendar';

const reply = (status: number, body: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
afterEach(() => vi.unstubAllGlobals());

describe('errors say what failed', () => {
  it('explains a proxy error page instead of "Something went wrong"', async () => {
    reply(502, '<html>Bad gateway</html>');
    await expect(api('/admin/signals', { method: 'POST', body: {} })).rejects.toThrow(/couldn’t publish your signal.*not responding/);
  });
  it('quotes the server reference for a server fault, and leaves field errors alone', async () => {
    reply(503, JSON.stringify({ error: { code: 'STORAGE_UNAVAILABLE', message: 'Storage is unavailable.', requestId: 'abcdef123456' } }));
    await expect(api('/journal/entries', { method: 'POST', body: {} })).rejects.toThrow('We couldn’t save your journal changes. Storage is unavailable. Reference: abcdef12');
    reply(400, JSON.stringify({ error: { code: 'BAD_REQUEST', message: 'Check the fields.' } }));
    await expect(api('/journal/entries', { method: 'POST', body: {} })).rejects.toThrow(/^Check the fields\.$/);
  });
});

describe('journal calendar', () => {
  it('shows each day’s result in words and opens the day', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
      url.includes('/calendar') ? { month: '2026-12', journaled: ['2026-12-03'], currencies: [{ currency: 'USD', totalMinor: -500, trades: 1, days: [{ period: '2026-12-03', trades: 1, wins: 0, losses: 1, netMinor: -500 }] }] }
        : { trades: [], entries: [] }))));
    render(<MemoryRouter initialEntries={['/journal/calendar?month=2026-12']}><Calendar /></MemoryRouter>);
    await userEvent.click(await screen.findByRole('button', { name: /2026-12-03.*1 lost, journal entry/ }));
    expect(await screen.findByText('No trades on this day.')).toBeInTheDocument();
  });
});
