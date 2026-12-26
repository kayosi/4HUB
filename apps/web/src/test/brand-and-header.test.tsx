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
  it('shows the logo, linking home, in the header, with the brand named in the footer', async () => {
    mockApi(plans, null);
    renderApp('/pricing');
    const header = within(await screen.findByRole('banner'));
    const logo = header.getByRole('link', { name: '4Hub Trading Lab, home' });
    expect(logo).toHaveAttribute('href', '/');
    expect(logo.querySelector('img')).toHaveAttribute('src', '/logo.png');
    expect(screen.getByRole('contentinfo')).toHaveTextContent('Trading Lab');
  });

  it('keeps the palette in the tokens, not scattered through the other stylesheets', () => {
    const t = css('tokens.css');
    expect(t).toMatch(/--bg:\s*#0a0f23/i);
    expect(t).toMatch(/--accent:\s*#38b6ff/i);
    for (const f of ['app.css', 'experience.css']) expect(css(f), f).not.toMatch(/#(38b6ff|f0737b|aac5f4|0a0f23)/i);
  });

  it('has the product name as page title and a favicon file', () => {
    const html = file('index.html');
    expect(html).toContain('<title>4Hub Trading Lab</title>');
    expect(html).toContain('href="/favicon.svg"');
  });
});

describe('the public header', () => {
  const visitor = async () => { mockApi(plans, null); renderApp('/pricing'); return within(await screen.findByRole('navigation', { name: 'Main' })); };

  it('lists the main destinations, with Trading as a menu, and Sign in and Create account', async () => {
    const nav = await visitor();
    for (const [name, href] of [['Signals', '/signals'], ['Markets', '/markets'], ['4HUB AI', '/ai'], ['Community', '/rooms'], ['Marketplace', '/marketplace'], ['Resources', '/resources'], ['Pricing', '/pricing'], ['Sign in', '/login']] as const) {
      expect(nav.getByRole('link', { name })).toHaveAttribute('href', href);
    }
    expect(nav.getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/register');
    expect(nav.getByRole('button', { name: 'Trading' })).toHaveAttribute('aria-expanded', 'false');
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

describe('the homepage hero', () => {
  it('has one main heading and offers the calls to action, without depending on a video file', async () => {
    mockApi(() => apiError(404, 'NOT_FOUND', 'x'), null);
    renderApp('/');
    expect(await screen.findByRole('heading', { level: 1, name: 'Trade with structure. Learn from every trade.' })).toBeInTheDocument();
    const main = within(screen.getByRole('main'));
    expect(main.getAllByRole('link', { name: 'Create an Account' })[0]).toHaveAttribute('href', '/register');
    expect(main.getAllByRole('link', { name: 'Sign In' })[0]).toHaveAttribute('href', '/login');
  });
});
