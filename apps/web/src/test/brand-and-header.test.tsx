import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, mockApi, renderApp, USER } from './mockApi';

afterEach(() => { vi.unstubAllGlobals(); });
const file = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const css = (f: string) => file(`src/styles/${f}`);
const plans = (c: { path: string }) => (c.path === '/billing/plans' ? { plans: [], providers: [] } : undefined);

describe('the 4HUB look', () => {
  it('has the original logo: a teal tile with a 4, then the 4HUB wordmark, in the header and the footer', async () => {
    mockApi(plans, null);
    renderApp('/pricing');
    const header = within(await screen.findByRole('banner'));
    const logo = header.getByRole('link', { name: '4HUB' });
    expect(logo).toHaveAttribute('href', '/');
    expect(logo.querySelector('.brand-mark')).toHaveTextContent('4');
    expect(logo.querySelector('.brand-mark')).toHaveAttribute('aria-hidden', 'true');
    expect(within(screen.getByRole('contentinfo')).getAllByText(/4HUB/).length).toBeGreaterThan(0);
  });

  it('uses the original teal palette, defined once in the tokens, with no leftovers of the other looks', () => {
    const t = css('tokens.css');
    expect(t).toMatch(/--bg:\s*#0b1220/i);
    expect(t).toMatch(/--accent:\s*#2dd4bf/i);
    expect(t).not.toMatch(/--accent-2|--logo-|--brand-/);
    for (const f of ['app.css', 'experience.css']) expect(css(f), f).not.toMatch(/#(38b6ff|f0737b|aac5f4|84cc16|0a0f23)|rgba\(\s*(56,\s*182,\s*255|240,\s*115,\s*123|132,\s*204,\s*22|10,\s*15,\s*35)/i);
    expect(css('app.css')).toMatch(/\.brand-mark \{[^}]*background: var\(--accent\)/);
  });

  it('has the original page title, description and tile favicon', () => {
    const html = file('index.html');
    expect(html).toContain('<title>4HUB</title>');
    expect(html).toMatch(/rel="icon" href="data:image\/svg\+xml[^"]*2DD4BF/i);
    expect(html).not.toMatch(/Trading Lab/);
  });

  it('has no video or other newer-look hero assets', () => {
    expect(() => file('public/media/hero-1080.mp4')).toThrow();
    expect(file('src/pages/Landing.tsx')).not.toMatch(/HeroMedia|<video/);
  });
});

describe('the simple public header', () => {
  const visitor = async () => { mockApi(plans, null); renderApp('/pricing'); return within(await screen.findByRole('navigation', { name: 'Main' })); };

  it('lists the main destinations directly, with Sign in and Create account (no dropdown menus)', async () => {
    const nav = await visitor();
    for (const [name, href] of [['Signals', '/signals'], ['Markets', '/markets'], ['Community', '/rooms'], ['Marketplace', '/marketplace'], ['Resources', '/resources'], ['Pricing', '/pricing'], ['Sign in', '/login']] as const) {
      expect(nav.getByRole('link', { name })).toHaveAttribute('href', href);
    }
    expect(nav.getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/register');
    expect(nav.queryByRole('button', { name: /trading/i })).not.toBeInTheDocument();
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

describe('the illustrated homepage hero', () => {
  it('leads with the headline and the workspace illustration, and offers the calls to action', async () => {
    mockApi(() => apiError(404, 'NOT_FOUND', 'x'), null);
    renderApp('/');
    expect(await screen.findByRole('heading', { level: 1, name: /one platform for the way you trade/i })).toBeInTheDocument();
    expect(screen.getByRole('figure', { name: /illustration of the 4HUB workspace/i })).toBeInTheDocument();
    const hero = within(screen.getByRole('region', { name: /one platform/i }));
    expect(hero.getByRole('link', { name: 'Create free account' })).toHaveAttribute('href', '/register');
    expect(hero.getByRole('link', { name: 'Explore the platform' })).toHaveAttribute('href', '#platform');
    expect(hero.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    expect(document.querySelector('video')).toBeNull();
  });
});
