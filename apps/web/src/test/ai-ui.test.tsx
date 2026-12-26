import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NAV_GROUPS } from '../components/layout/navConfig';
import { AskAiCard } from '../components/ai/AskAiCard';
import { JournalWidget } from '../components/dashboard/JournalWidget';
import Ai from '../pages/Ai';

const STATUS = { configured: true, premium: false, limit: 5, used: 1, remaining: 4, resetsAt: '', capabilities: { chart: false, journal: false }, maxImageMb: 5, retentionDays: 90 };
const DISCLAIMER = 'Educational analysis only, not financial advice.';

function mockApi(status: Partial<typeof STATUS> = {}) {
  const posts: { url: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return Response.json({ conversationId: 'c1', message: { id: 'm1', role: 'assistant', kind: 'chat', content: '## Risk\n<img src=x onerror=alert(1)>', disclaimer: DISCLAIMER, sources: [] } });
    }
    if (url.includes('/ai/status')) return Response.json({ ...STATUS, ...status });
    return Response.json({ conversations: [] });
  }));
  return posts;
}
const show = (entry: string | { pathname: string; state: unknown }, el = <Ai />) =>
  render(<MemoryRouter initialEntries={[entry]}><Routes><Route path="/ai" element={el} /><Route path="/dashboard" element={<AskAiCard />} /></Routes></MemoryRouter>);
afterEach(() => vi.unstubAllGlobals());

describe('4HUB AI navigation', () => {
  it('puts Journal right after Track record, then 4HUB AI with a premium badge', () => {
    const labels = NAV_GROUPS.find((g) => g.id === 'trading')!.items.map((i) => i.label);
    expect(labels.slice(0, 5)).toEqual(['Signals', 'Markets', 'Track record', 'Journal', '4HUB AI']);
    expect(NAV_GROUPS[0]!.items.find((i) => i.to === '/ai')!.badge).toBe('premium');
  });
});

describe('4HUB AI page', () => {
  it('sends a question and shows the answer as text with the disclaimer', async () => {
    const posts = mockApi();
    const { container } = show('/ai');
    expect(await screen.findByText(/4 of 5 requests left/)).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Your message' }), 'What is risk?');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(DISCLAIMER)).toBeInTheDocument();
    expect(posts[0]).toMatchObject({ url: '/api/ai/chat', body: { message: 'What is risk?' } });
    expect(container.querySelector('img')).toBeNull();
  });

  it('explains a signal by id only, once', async () => {
    const posts = mockApi();
    show({ pathname: '/ai', state: { explain: 's1', key: 'k1' } });
    await screen.findByText(DISCLAIMER);
    expect(posts).toEqual([{ url: '/api/ai/signals/s1/explain', body: { requestKey: 'k1' } }]);
  });

  it('offers an upgrade at the limit and locks premium modes', async () => {
    mockApi({ remaining: 0 });
    show('/ai');
    expect(await screen.findByRole('link', { name: 'Upgrade to premium' })).toHaveAttribute('href', '/pricing');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Chart analysis' }));
    expect(screen.getByRole('link', { name: 'See premium plans' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Chart screenshot/)).toBeNull();
  });

  it('previews a chart chosen by a premium member', async () => {
    mockApi({ premium: true });
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
    show({ pathname: '/ai', state: { mode: 'chart' } });
    await screen.findByText(/requests left/);
    await userEvent.upload(screen.getByLabelText(/Chart screenshot/), new File(['x'], 'c.png', { type: 'image/png' }));
    expect(screen.getByRole('img', { name: 'Chart you selected' })).toHaveAttribute('src', 'blob:preview');
  });
});

describe('Overview quick access', () => {
  it('shows the remaining allowance and carries the question to the assistant without sending it', async () => {
    const posts = mockApi();
    show('/dashboard', <Ai />);
    const card = within((await screen.findByRole('heading', { name: 'Ask 4HUB AI' })).closest('section')!);
    expect(await card.findByText('4 of 5 free questions left today.')).toBeInTheDocument();
    await userEvent.type(card.getByRole('textbox'), 'Explain risk');
    await userEvent.click(card.getByRole('button', { name: 'Ask' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Your message' })).toHaveValue('Explain risk'));
    expect(posts).toHaveLength(0);
  });
});

describe('Overview journal', () => {
  it('shows the latest entry and saves a quick note', async () => {
    const posts: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') { posts.push(JSON.parse(String(init.body))); return Response.json({ entry: {} }); }
      expect(url).toContain('/journal/overview?from=');
      return Response.json({ metrics: [], goals: [], recentEntries: [{ id: 'e1', kind: 'general', title: 'Waited for confirmation', createdAt: '2026-12-01T00:00:00Z' }] });
    }));
    render(<MemoryRouter><JournalWidget /></MemoryRouter>);
    expect(await screen.findByText('Waited for confirmation')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Quick journal note' }), 'Stayed patient');
    await userEvent.click(screen.getByRole('button', { name: 'Save note' }));
    expect(await screen.findByText('Saved to your journal.')).toBeInTheDocument();
    expect(posts).toEqual([{ kind: 'general', title: 'Stayed patient', notes: 'Stayed patient' }]);
  });
});
