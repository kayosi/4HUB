import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { embedUrl, isVideoId, thumbnailUrl, watchUrl, youtubeIdFrom } from '../lib/youtube';

/** Prompt 7: the public Resources page (videos + "I want to be trained") and the administrator's page for them. */
const ID = 'dQw4w9WgXcQ';
interface Call { url: string; method: string; body?: Record<string, unknown> }
type Reply = { status?: number; body?: unknown } | undefined;

function server(handler: (c: Call) => Reply) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const call: Call = { url: String(input).replace(/^\/api/, ''), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const r = handler(call) ?? { status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found' } } };
    const status = r.status ?? 200;
    return { ok: status < 400, status, json: async () => r.body } as Response;
  }));
  return calls;
}
const user = (role: string) => ({ user: { id: 'u1', email: 'ada@example.com', displayName: 'Ada Lovelace', role, createdAt: '2026-01-01', access: { tier: 'free', premium: false } } });
const visitor = { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'Sign in' } } };
const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
const video = (over: Record<string, unknown> = {}) => ({ id: 'r1', title: 'Reading candlesticks', description: 'The basics.', youtubeId: ID, createdAt: '2026-01-01T00:00:00Z', ...over });
afterEach(() => vi.unstubAllGlobals());

describe('YouTube link helper', () => {
  it.each([`https://www.youtube.com/watch?v=${ID}&t=9`, `https://youtu.be/${ID}?si=x`, `https://www.youtube.com/shorts/${ID}`, `youtube.com/embed/${ID}`, `  https://m.youtube.com/watch?v=${ID} `])('accepts %s', (l) => expect(youtubeIdFrom(l)).toBe(ID));
  it.each(['', 'javascript:alert(1)', 'https://evil.example/watch?v=' + ID, 'https://youtube.com.evil.example/watch?v=' + ID, 'https://www.youtube.com/playlist?list=PL1', ID, 'https://user:pw@youtube.com/watch?v=' + ID])('rejects %s', (l) => expect(youtubeIdFrom(l)).toBeNull());
  it('builds addresses from the id only', () => {
    expect(isVideoId(ID)).toBe(true); expect(isVideoId('javascript:alert(1)')).toBe(false);
    expect(embedUrl(ID)).toBe(`https://www.youtube-nocookie.com/embed/${ID}`);
    expect(watchUrl(ID)).toBe(`https://www.youtube.com/watch?v=${ID}`);
    expect(thumbnailUrl(ID)).toBe(`https://i.ytimg.com/vi/${ID}/hqdefault.jpg`);
  });
});

describe('public Resources page', () => {
  const visitorApi = (resources: unknown[]) => (c: Call): Reply => (c.url === '/me' ? visitor : c.url === '/resources' ? { body: { resources } } : undefined);

  it('shows the videos to a visitor with no sign-in, with previews and a link to YouTube', async () => {
    const calls = server(visitorApi([video(), video({ id: 'r2', title: 'Risk management', description: null, youtubeId: 'aaaaaaaaaaa' })]));
    renderAt('/resources');
    expect(await screen.findByRole('heading', { level: 1, name: 'Resources' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 3, name: 'Reading candlesticks' })).toBeInTheDocument();
    expect(screen.getByText('The basics.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play video: Risk management' })).toBeInTheDocument();
    const imgs = document.querySelectorAll('.video-media img');
    expect([...imgs].map((i) => i.getAttribute('src'))).toEqual([thumbnailUrl(ID), thumbnailUrl('aaaaaaaaaaa')]);
    const link = screen.getAllByRole('link', { name: /Watch on YouTube/ })[0]!;
    expect(link).toHaveAttribute('href', watchUrl(ID));
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(calls.some((c) => c.url === '/resources')).toBe(true);
    expect(document.querySelector('iframe')).toBeNull(); // no player is loaded until someone asks for one
  });

  it('shows the plain play button, not a broken-image icon, when a video has no preview picture', async () => {
    server(visitorApi([video()]));
    renderAt('/resources');
    await screen.findByRole('button', { name: 'Play video: Reading candlesticks' });
    fireEvent.error(document.querySelector('.video-media img')!);
    await waitFor(() => expect(document.querySelector('.video-media img')).toBeNull());
    expect(screen.getByRole('button', { name: 'Play video: Reading candlesticks' })).toBeInTheDocument(); // still playable
  });

  it('plays the video on the page, in the privacy-enhanced player, when the preview is pressed', async () => {
    server(visitorApi([video()]));
    renderAt('/resources');
    await userEvent.click(await screen.findByRole('button', { name: 'Play video: Reading candlesticks' }));
    const frame = document.querySelector('iframe')!;
    expect(frame.getAttribute('src')).toBe(`${embedUrl(ID)}?autoplay=1&rel=0`);
    expect(frame).toHaveAttribute('title', 'Reading candlesticks');
    expect(frame).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin'); // YouTube will not play without knowing the embedding site
    expect(frame).toHaveAttribute('allowfullscreen');
    expect(screen.queryByRole('button', { name: /Play video/ })).not.toBeInTheDocument();
  });

  it('never turns hostile data into an address or markup', async () => {
    server(visitorApi([video({ id: 'bad', title: '<img src=x onerror=alert(1)> Free money', youtubeId: 'javascript:alert(1)' })]));
    const { container } = renderAt('/resources');
    expect(await screen.findByText('<img src=x onerror=alert(1)> Free money')).toBeInTheDocument(); // shown as plain text
    expect(container.querySelector('img[onerror]')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(screen.queryByRole('link', { name: /Watch on YouTube/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Play video/ })).not.toBeInTheDocument();
  });

  it('explains an empty list and a failed load, and the training form is there either way', async () => {
    server(visitorApi([]));
    const first = renderAt('/resources');
    expect(await screen.findByText('Videos are coming soon')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Want to be trained how to trade/ })).toBeInTheDocument();
    first.unmount();

    server((c) => (c.url === '/me' ? visitor : c.url === '/resources' ? { status: 500, body: { error: { code: 'X', message: 'boom' } } } : undefined));
    renderAt('/resources');
    expect(await screen.findByText(/could not load the videos/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Want to be trained how to trade/ })).toBeInTheDocument();
  });

  it('carries the risk disclosure', async () => {
    server(visitorApi([]));
    renderAt('/resources');
    await screen.findByRole('heading', { level: 1, name: 'Resources' });
    expect(within(screen.getByRole('main')).getByText(/Educational content only, not financial advice/i)).toBeInTheDocument();
  });
});

describe('training request form', () => {
  const api = (post?: (c: Call) => Reply) => (c: Call): Reply => {
    if (c.url === '/me') return visitor;
    if (c.url === '/resources') return { body: { resources: [] } };
    if (c.url === '/training-requests') return post?.(c) ?? { status: 201, body: { received: true } };
    return undefined;
  };
  const fill = async (name = 'Wanjiru Kamau', email = 'wanjiru@example.com') => {
    await userEvent.type(await screen.findByLabelText('Your name'), name);
    await userEvent.type(screen.getByLabelText('Email address'), email);
  };

  it('sends the request without an account and confirms it', async () => {
    const calls = server(api());
    renderAt('/resources');
    await fill();
    await userEvent.selectOptions(screen.getByLabelText('Your trading experience'), 'intermediate');
    await userEvent.selectOptions(screen.getByLabelText('I am interested in'), 'instructor');
    await userEvent.type(screen.getByLabelText(/Anything we should know/), 'Weekend classes please');
    await userEvent.click(screen.getByRole('button', { name: 'Send my request' }));
    expect(await screen.findByRole('heading', { name: /we have your request/i })).toBeInTheDocument();
    expect(screen.getByText(/contact you at wanjiru@example.com/)).toBeInTheDocument();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.url).toBe('/training-requests');
    expect(post.body).toMatchObject({ name: 'Wanjiru Kamau', email: 'wanjiru@example.com', level: 'intermediate', interest: 'instructor', message: 'Weekend classes please' });
    expect(post.body!.website).toBeUndefined(); // the hidden anti-spam field stays empty for a person
  });

  it('checks the form before sending anything', async () => {
    const calls = server(api());
    renderAt('/resources');
    await userEvent.click(await screen.findByRole('button', { name: 'Send my request' }));
    expect(await screen.findByText('Enter your name')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('shows the server\'s message next to the field it is about, and a clear message when rate limited', async () => {
    server(api(() => ({ status: 400, body: { error: { code: 'BAD_REQUEST', message: 'Validation failed', details: { phone: 'Enter a valid phone number, or leave it empty' } } } })));
    const first = renderAt('/resources');
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Send my request' }));
    expect(await screen.findByText('Enter a valid phone number, or leave it empty')).toBeInTheDocument();
    first.unmount();

    server(api(() => ({ status: 429, body: { error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded' } } })));
    renderAt('/resources');
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Send my request' }));
    expect(await screen.findByText(/sent several requests already/i)).toBeInTheDocument();
  });

  it('hides the anti-spam field from people and from screen readers', async () => {
    server(api());
    renderAt('/resources');
    await screen.findByLabelText('Your name');
    const field = document.getElementById('tr-website')!;
    expect(field.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(field).toHaveAttribute('tabindex', '-1');
    expect(screen.queryByRole('textbox', { name: /Leave this field empty/ })).not.toBeInTheDocument();
  });

  it('fills in the name and email of a signed-in member', async () => {
    server((c) => (c.url === '/me' ? { body: user('free') } : api()(c)));
    renderAt('/resources');
    expect(await screen.findByDisplayValue('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByDisplayValue('ada@example.com')).toBeInTheDocument();
  });
});

describe('administrator: Resources page', () => {
  const adminApi = (state: { resources: unknown[]; requests?: unknown[] }, extra?: (c: Call) => Reply) => (c: Call): Reply => {
    if (c.url === '/me') return { body: user('admin') };
    if (extra) { const r = extra(c); if (r) return r; }
    if (c.url === '/admin/resources' && c.method === 'GET') return { body: { resources: state.resources } };
    if (c.url === '/admin/training-requests' || c.url.startsWith('/admin/training-requests?')) return { body: { requests: state.requests ?? [], total: (state.requests ?? []).length, newCount: 1 } };
    if (c.url === '/notifications/unread-count') return { body: { unread: 0 } };
    return undefined;
  };
  const adminVideo = (over: Record<string, unknown> = {}) => ({ ...video(), status: 'published', sortOrder: 0, updatedAt: '2026-01-01T00:00:00Z', ...over });

  it('is reachable only by administrators', async () => {
    server((c) => (c.url === '/me' ? { body: user('moderator') } : undefined));
    renderAt('/admin/resources');
    expect(await screen.findByText(/does not have permission/i)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Add a video' })).not.toBeInTheDocument();
  });

  it('shows a live preview of the pasted link and adds the video', async () => {
    const calls = server(adminApi({ resources: [] }, (c) => (c.method === 'POST' && c.url === '/admin/resources' ? { status: 201, body: { resource: adminVideo() } } : undefined)));
    renderAt('/admin/resources');
    const link = await screen.findByLabelText('YouTube link');
    expect(screen.getByText('Paste a link to see the preview.')).toBeInTheDocument();
    await userEvent.type(link, 'https://evil.example/x');
    expect(screen.getByText(/does not look like a YouTube video link/)).toBeInTheDocument();
    await userEvent.clear(link);
    await userEvent.type(link, `https://youtu.be/${ID}?si=share`);
    expect(screen.getByAltText('Preview of the video you pasted')).toHaveAttribute('src', thumbnailUrl(ID));
    await userEvent.type(screen.getByLabelText('Title'), 'Reading candlesticks');
    await userEvent.click(screen.getByRole('button', { name: 'Add video' }));
    expect(await screen.findByText(/now on the public Resources page/)).toBeInTheDocument();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body).toMatchObject({ title: 'Reading candlesticks', url: `https://youtu.be/${ID}?si=share`, status: 'published', sortOrder: 0 });
  });

  it('refuses a bad link or a missing title without calling the server', async () => {
    const calls = server(adminApi({ resources: [] }));
    renderAt('/admin/resources');
    await userEvent.type(await screen.findByLabelText('YouTube link'), 'https://www.youtube.com/playlist?list=PL1');
    await userEvent.click(screen.getByRole('button', { name: 'Add video' }));
    expect(await screen.findByText(/Paste the link to a single YouTube video/)).toBeInTheDocument();
    expect(screen.getByText(/title of at least 3 characters/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('hides, republishes and deletes a video (deleting asks first)', async () => {
    const calls = server(adminApi({ resources: [adminVideo()] }, (c) => (c.method === 'PATCH' || c.method === 'DELETE' ? { status: c.method === 'DELETE' ? 204 : 200, body: { resource: adminVideo({ status: 'draft' }) } } : undefined)));
    renderAt('/admin/resources');
    await userEvent.click(await screen.findByRole('button', { name: 'Hide Reading candlesticks' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ status: 'draft' }));

    await userEvent.click(screen.getByRole('button', { name: 'Delete Reading candlesticks' }));
    expect(await screen.findByText('Delete this video?')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false); // nothing deleted yet
    await userEvent.click(screen.getByRole('button', { name: 'Delete video' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === '/admin/resources/r1')).toBe(true));
  });

  it('lists training requests with contact links and lets the administrator mark them handled', async () => {
    const request = { id: 't1', name: 'Wanjiru Kamau', email: 'wanjiru@example.com', phone: '+254 712 345 678', level: 'beginner', interest: 'instructor', message: 'Weekend classes please', status: 'new', isMember: false, createdAt: '2026-01-02T10:00:00Z' };
    const calls = server(adminApi({ resources: [], requests: [request] }, (c) => (c.method === 'PATCH' ? { body: { request: { ...request, status: 'contacted' } } } : undefined)));
    renderAt('/admin/resources');
    await userEvent.click(await screen.findByRole('tab', { name: 'Training requests' }));
    const card = (await screen.findByText('Wanjiru Kamau')).closest('li')!;
    expect(within(card).getByRole('link', { name: 'wanjiru@example.com' })).toHaveAttribute('href', 'mailto:wanjiru@example.com');
    expect(within(card).getByRole('link', { name: '+254 712 345 678' })).toHaveAttribute('href', 'tel:+254712345678');
    expect(within(card).getByText('Weekend classes please')).toBeInTheDocument();
    expect(within(card).getByText('Instructor')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 waiting for a reply');
    await userEvent.selectOptions(within(card).getByLabelText('Status'), 'contacted');
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: '/admin/training-requests/t1', body: { status: 'contacted' } }));
  });
});

describe('page margins for visitors', () => {
  it('give the shared pages a container for a visitor (once), and leave members and the pages that bring their own alone', async () => {
    const base = (c: Call): Reply => (c.url === '/resources' ? { body: { resources: [] } } : c.url === '/billing/plans' ? { body: { plans: [], providers: [] } } : undefined);
    const containers = () => screen.getByRole('main').querySelectorAll('.container').length;

    server((c) => (c.url === '/me' ? visitor : base(c)));
    const shared = renderAt('/resources');
    await screen.findByRole('heading', { level: 1, name: 'Resources' });
    await waitFor(() => expect(screen.getByRole('main').firstElementChild).toHaveClass('container', 'page')); // otherwise the text touches the screen edge on a phone
    shared.unmount();

    server((c) => (c.url === '/me' ? visitor : base(c)));
    const own = renderAt('/pricing'); // brings its own container: it must not get a second one
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(containers()).toBe(1));
    own.unmount();

    server((c) => (c.url === '/me' ? { body: user('free') } : base(c)));
    renderAt('/resources'); // members already have the container from their layout
    await screen.findByRole('heading', { level: 1, name: 'Resources' });
    await waitFor(() => expect(containers()).toBe(0));
  });
});
