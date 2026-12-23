import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HeroMedia, HERO_VIDEO } from '../components/home/HeroMedia';
import { Logo, BRAND_NAME } from '../components/brand/Logo';
import { apiError, mockApi, renderApp, USER } from './mockApi';

afterEach(() => { vi.unstubAllGlobals(); });
const file = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const css = (f: string) => file(`src/styles/${f}`);

describe('brand', () => {
  it('shows the logo in the header and the footer, and the name reads "4Hub Trading Lab"', async () => {
    mockApi((c) => (c.path === '/signals' ? { signals: [] } : undefined), null);
    renderApp('/');
    const header = within(await screen.findByRole('banner'));
    const link = header.getByRole('link', { name: '4Hub Trading Lab, home' });
    expect(link).toHaveTextContent('4Hub Trading Lab');
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: '4Hub Trading Lab, home' })).toBeInTheDocument();
    expect(file('index.html')).toContain('<title>4Hub Trading Lab</title>');
  });

  it('keeps "Trading Lab" as its own line under the logo, not inside it', () => {
    const { container } = render(<MemoryRouter><Logo /></MemoryRouter>);
    const logo = container.querySelector('.brand-logo')!;
    expect(logo.querySelector('svg.brand-mark')).not.toBeNull(); // the 4 with the arrow
    expect(logo.querySelector('.brand-hub')).toHaveTextContent('Hub');
    expect(logo).not.toHaveTextContent('Trading Lab');
    const sub = container.querySelector('.brand-sub')!;
    expect(sub).toHaveTextContent('Trading Lab');
    expect(logo.contains(sub)).toBe(false);
    expect(logo.nextElementSibling).toBe(sub); // directly below
    expect(css('experience.css')).toMatch(/\.brand \{[^}]*flex-direction: column/);
  });

  it.each(['/login', '/register'])('shows the logo on %s', async (path) => {
    mockApi(() => undefined, null);
    renderApp(path);
    expect(within(await screen.findByRole('main')).getByRole('link', { name: '4Hub Trading Lab, home' })).toBeInTheDocument();
  });

  it('is one component with a light-background tone, and a decorative mark', () => {
    const { container } = render(<MemoryRouter><Logo tone="light" /></MemoryRouter>);
    expect(container.querySelector('.brand-on-light')).not.toBeNull();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(container).toHaveTextContent(BRAND_NAME);
  });

  it('takes its palette from the logo, defined once in the tokens, with no copies of the old colours in the CSS', () => {
    const t = css('tokens.css');
    expect(t).toMatch(/--bg:\s*#0a0f23/i);
    expect(t).toMatch(/--accent:\s*#38b6ff/i); // sky blue
    expect(t).toMatch(/--accent-2:\s*#f0737b/i); // coral
    expect(t).toMatch(/--brand-periwinkle:\s*#aac5f4/i);
    for (const f of ['app.css', 'experience.css']) {
      expect(css(f), f).not.toMatch(/#(2dd4bf|84cc16|0b1220)|rgba\(\s*(45,\s*212,\s*191|132,\s*204,\s*22|11,\s*18,\s*32)/i);
      expect(css(f), f).not.toMatch(/#(38b6ff|f0737b|aac5f4)/i); // brand colours are written once, in tokens.css
    }
  });

  it('keeps the coral for emphasis and sky blue for buttons, so a call to action never looks like a loss', () => {
    const e = css('experience.css');
    expect(e).toMatch(/\.btn-cta \{[^}]*background: var\(--accent\)/);
    expect(e).not.toMatch(/(^|\n)\.btn[^{\n]*\{[^}]*var\(--accent-2\)/);
  });

  it('serves the logo as files too: a favicon and the standalone mark', () => {
    expect(file('index.html')).toMatch(/rel="icon"[^>]*href="\/favicon\.svg"/);
    for (const f of ['favicon.svg', 'logo-mark.svg']) expect(file(`public/${f}`)).toMatch(/#f0737b[\s\S]*#aac5f4/);
  });
});

describe('public navigation', () => {
  const plans = (c: { path: string }) => (c.path === '/billing/plans' ? { plans: [], providers: [] } : undefined);
  const visitor = async () => { mockApi(plans, null); renderApp('/pricing'); return within(await screen.findByRole('navigation', { name: 'Main' })); };

  it('is short: a Trading menu, Resources, Marketplace, Community, Pricing, Sign in and Create account', async () => {
    const nav = await visitor();
    for (const [name, href] of [['Resources', '/resources'], ['Marketplace', '/marketplace'], ['Community', '/rooms'], ['Pricing', '/pricing'], ['Sign in', '/login']] as const) {
      expect(nav.getByRole('link', { name })).toHaveAttribute('href', href);
    }
    expect(nav.getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/register');
    expect(nav.getByRole('button', { name: /trading/i })).toBeInTheDocument();
  });

  it('groups Signals, Markets and Track record under Trading, opens with a click and closes on Escape or an outside click', async () => {
    const nav = await visitor();
    const trigger = nav.getByRole('button', { name: /trading/i });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    for (const [name, href] of [['Signals', '/signals'], ['Markets', '/markets'], ['Track record', '/performance']] as const) expect(nav.getByRole('link', { name })).toHaveAttribute('href', href);
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{Escape}');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
    await userEvent.click(trigger);
    await userEvent.click(document.body);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes the menu after choosing a destination', async () => {
    const nav = await visitor();
    await userEvent.click(nav.getByRole('button', { name: /trading/i }));
    await userEvent.click(nav.getByRole('link', { name: 'Markets' }));
    expect(await screen.findByRole('heading', { name: 'Markets', level: 1 })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: /trading/i })).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows signed-in members their dashboard and a Sign out button instead of Sign in', async () => {
    mockApi(plans, USER());
    renderApp('/pricing');
    const nav = within(await screen.findByRole('navigation', { name: 'Main' }));
    expect(await nav.findByRole('link', { name: 'Dashboard' })).toBeInTheDocument();
    expect(nav.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(nav.queryByRole('link', { name: 'Create account' })).not.toBeInTheDocument();
  });
});

describe('homepage hero video', () => {
  const matchMedia = (reduce: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduce && q.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
  const head = (ok: boolean, type = 'video/mp4') => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, headers: { get: () => type } }) as unknown as Response));

  it('plays a muted, looping, inline video with a poster when the file exists', async () => {
    matchMedia(false); head(true);
    const { container } = render(<HeroMedia />);
    const v = await waitFor(() => { const e = container.querySelector('video'); if (!e) throw new Error('no video yet'); return e; });
    expect(v.muted).toBe(true);
    for (const a of ['loop', 'playsinline', 'autoplay']) expect(v).toHaveAttribute(a);
    expect(v).toHaveAttribute('poster', '/media/hero-poster.jpg');
    expect(v.querySelector('source')).toHaveAttribute('src', HERO_VIDEO);
    expect(v.querySelector('track')).toBeNull();
    expect(container.querySelector('.hero-overlay')).not.toBeNull();
    expect(container.firstChild).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows only the still backdrop when the visitor prefers reduced motion, and never even asks for the video', async () => {
    matchMedia(true); head(true);
    const { container } = render(<HeroMedia />);
    await new Promise((r) => setTimeout(r, 30));
    expect(container.querySelector('video')).toBeNull();
    expect(container.querySelector('svg.hero-static')).not.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('falls back to the still backdrop when the file is missing (the server answers with a page, not a video)', async () => {
    matchMedia(false); head(true, 'text/html');
    const { container } = render(<HeroMedia />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 30));
    expect(container.querySelector('video')).toBeNull();
    expect(container.querySelector('svg.hero-static')).not.toBeNull();
  });

  it('drops the video if the browser cannot play it', async () => {
    matchMedia(false); head(true);
    const { container } = render(<HeroMedia />);
    const v = await waitFor(() => { const e = container.querySelector('video'); if (!e) throw new Error('no video yet'); return e; });
    v.dispatchEvent(new Event('error'));
    await waitFor(() => expect(container.querySelector('video')).toBeNull());
  });

  it('covers the hero without distortion', () => {
    expect(css('experience.css')).toMatch(/\.hero-video \{[^}]*object-fit: cover/);
    expect(css('experience.css')).toMatch(/\.lp-hero \{[^}]*min-height/);
  });
});

describe('sign in wording', () => {
  it('uses "Sign in" consistently (the login page is reached from a "Sign in" link)', async () => {
    mockApi(() => apiError(401, 'UNAUTHENTICATED', 'x'), null);
    renderApp('/login');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
  });
});
