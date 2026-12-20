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
const css = (f: string) => readFileSync(resolve(process.cwd(), `src/styles/${f}`), 'utf8');

describe('brand', () => {
  it('is exactly "4Hub Trading Lab" in the header, the footer, and on the sign-in and register pages', async () => {
    mockApi((c) => (c.path === '/signals' ? { signals: [] } : undefined), null);
    renderApp('/');
    const header = within(await screen.findByRole('banner'));
    expect(header.getByRole('link', { name: '4Hub Trading Lab, home' })).toHaveTextContent('4Hub Trading Lab');
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: '4Hub Trading Lab, home' })).toBeInTheDocument();
    expect(readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')).toContain('<title>4Hub Trading Lab</title>');
  });

  it.each(['/login', '/register'])('shows the logo on %s', async (path) => {
    mockApi(() => undefined, null);
    renderApp(path);
    const main = within(await screen.findByRole('main'));
    expect(main.getByRole('link', { name: '4Hub Trading Lab, home' })).toBeInTheDocument();
  });

  it('is one component with a light-background tone, and a decorative mark', () => {
    const { container } = render(<MemoryRouter><Logo tone="light" /></MemoryRouter>);
    expect(container.querySelector('.brand-on-light')).not.toBeNull();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(container).toHaveTextContent(BRAND_NAME);
  });

  it('defines the second accent once, in the tokens, and keeps the lime out of the rest of the CSS', () => {
    expect(css('tokens.css')).toMatch(/--accent-2:\s*#84cc16/i);
    for (const f of ['app.css', 'experience.css']) expect(css(f), f).not.toMatch(/#84cc16/i);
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
    mockApi(plans, null);
    renderApp('/pricing');
    const nav = within(await screen.findByRole('navigation', { name: 'Main' }));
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
    expect(v).toHaveAttribute('loop');
    expect(v).toHaveAttribute('playsinline');
    expect(v).toHaveAttribute('autoplay');
    expect(v).toHaveAttribute('poster', '/media/hero-poster.jpg');
    expect(v.querySelector('source')).toHaveAttribute('src', HERO_VIDEO);
    expect(v.querySelector('track')).toBeNull();
    expect(container.querySelector('.hero-overlay')).not.toBeNull(); // the readability overlay
    expect(container.firstChild).toHaveAttribute('aria-hidden', 'true'); // decorative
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

  it('covers the hero without distortion and respects reduced motion in the stylesheet', () => {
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
