import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, mockApi, renderApp } from './mockApi';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const visit = (path: string) => { mockApi(() => apiError(404, 'NOT_FOUND', 'x'), null); renderApp(path); };

describe('public footer', () => {
  it('only links to routes that exist, and dates itself', async () => {
    visit('/contact');
    const footer = within(await screen.findByRole('contentinfo'));
    const app = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    for (const a of footer.getAllByRole('link')) {
      const path = a.getAttribute('href')!.split('#')[0]!;
      expect(path === '/' || app.includes(`'${path}'`) || app.includes(`"${path}"`) || app.includes(`"${path}/*"`), path).toBe(true);
    }
    expect(footer.getByText(new RegExp(`© ${new Date().getFullYear()} 4Hub Trading Lab`))).toBeInTheDocument();
  });

  it('shows no contact or social details unless configured, and only https social links', async () => {
    visit('/contact');
    expect(await screen.findByText(/has not been published yet/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: /social media/ })).not.toBeInTheDocument();
  });

  it('shows the configured address and accounts', async () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', 'help@example.com');
    vi.stubEnv('VITE_SOCIAL_X', 'https://x.com/example');
    vi.stubEnv('VITE_SOCIAL_TELEGRAM', 'javascript:alert(1)');
    visit('/contact');
    const footer = within(await screen.findByRole('contentinfo'));
    expect(footer.getByRole('link', { name: 'help@example.com' })).toHaveAttribute('href', 'mailto:help@example.com');
    const social = within(footer.getByRole('list', { name: /social media/ }));
    expect(social.getAllByRole('link')).toHaveLength(1);
  });
});

describe('legal pages', () => {
  it.each([['/terms', 'Terms of Service'], ['/privacy', 'Privacy Policy'], ['/risk', 'Risk Disclosure'], ['/refunds', 'Refunds and Cancellation'], ['/cookies', 'Cookie Policy']])('%s is marked as a draft and sets its title', async (path, title) => {
    visit(path);
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByText(/awaiting legal review/)).toBeInTheDocument();
    expect(document.title).toBe(`${title} | 4Hub Trading Lab`);
  });
});

describe('header groups', () => {
  it('keeps learning and community destinations in two menus', async () => {
    visit('/contact');
    const nav = within(await screen.findByRole('navigation', { name: 'Main' }));
    for (const name of ['Learn', 'Community']) {
      const button = nav.getByRole('button', { name });
      await userEvent.click(button);
      expect(button).toHaveAttribute('aria-expanded', 'true');
    }
    expect(nav.getByRole('link', { name: 'Questions' })).toHaveAttribute('href', '/#faq');
  });
});

describe('homepage additions', () => {
  it('presents 4HUB AI, an empty track record without figures, and questions', async () => {
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    visit('/');
    expect(await screen.findByRole('link', { name: 'Explore 4HUB AI' })).toHaveAttribute('href', '/ai');
    expect(screen.getByText('No results to show yet')).toBeInTheDocument();
    expect(screen.getByText('Can I cancel?')).toBeInTheDocument();
  });
});
