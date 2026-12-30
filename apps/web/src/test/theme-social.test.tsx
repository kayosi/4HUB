import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeToggle } from '../components/layout/ThemeToggle';
import { SocialSection } from '../components/social/Social';

afterEach(() => { vi.unstubAllGlobals(); delete document.documentElement.dataset.theme; window.localStorage.clear(); });
const links = (list: unknown[]) => vi.stubGlobal('fetch', vi.fn(async () => Response.json({ links: list })));
const show = (isAdmin = false) => render(<MemoryRouter><SocialSection isAdmin={isAdmin} /></MemoryRouter>);

describe('theme switch', () => {
  it('changes the theme and remembers it', async () => {
    render(<ThemeToggle />);
    await userEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(window.localStorage.getItem('4hub-theme')).toBe('light');
    await userEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});

describe('social section', () => {
  it('opens each saved account in a new tab', async () => {
    links([{ platform: 'tiktok', url: 'https://tiktok.com/@hub', handle: '@hub', description: '' }]);
    show();
    const a = await screen.findByRole('link', { name: '4HUB on TikTok (@hub)' });
    expect(a).toHaveAttribute('href', 'https://tiktok.com/@hub');
    expect(a).toHaveAttribute('target', '_blank');
  });
  it('shows visitors nothing without accounts, and tells an administrator where to add them', async () => {
    links([]);
    const { container } = show();
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
    show(true);
    expect(await screen.findByRole('link', { name: 'Add your social links' })).toHaveAttribute('href', '/admin/social');
  });
});
