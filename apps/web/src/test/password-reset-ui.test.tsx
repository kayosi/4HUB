import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ForgotPassword, ResetPassword } from '../pages/authForms';

afterEach(() => vi.unstubAllGlobals());
const show = (el: React.ReactElement, url = '/') => render(<MemoryRouter initialEntries={[url]}>{el}</MemoryRouter>);

describe('password reset pages', () => {
  it.each([[{ ok: true }, /reset link has been sent/], [{ ok: true, emailEnabled: false }, /not set up on this site/]])('says what happened (%o)', async (reply, text) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(reply, { status: 202 })));
    show(<ForgotPassword />);
    await userEvent.type(screen.getByLabelText('Email'), 'a@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('refuses mismatched passwords, then sends the token from the link', async () => {
    const fetch = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    show(<ResetPassword />, '/reset-password?token=abc');
    await userEvent.type(screen.getByLabelText('New password'), 'a-long-password');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a-different-one');
    await userEvent.click(screen.getByRole('button', { name: 'Update password' }));
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByLabelText('Confirm new password'));
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a-long-password');
    await userEvent.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByText(/Password updated/)).toBeInTheDocument();
    expect(JSON.parse(String((fetch.mock.calls[0] as unknown[])[1] && ((fetch.mock.calls[0] as unknown[])[1] as RequestInit).body))).toEqual({ token: 'abc', password: 'a-long-password' });
  });
});
