import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';

type Call = { url: string; method: string; body?: Record<string, unknown> };
function start(register?: (b: Record<string, unknown>) => { status: number; body: unknown }) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ url, method, body });
    let status = 401;
    let out: unknown = { error: { code: 'UNAUTHENTICATED', message: 'x' } };
    if (url.endsWith('/auth/register') && register) ({ status, body: out } = register(body!));
    else if (!url.endsWith('/me') && !url.endsWith('/auth/register')) { status = 200; out = { notifications: [], unread: 0, signals: [], resources: [], rooms: [], products: [], plans: [], purchases: [], total: 0 }; }
    return { ok: status < 400, status, json: async () => out } as Response;
  }));
  return calls;
}
const renderRegister = () => render(<MemoryRouter initialEntries={['/register']}><AuthProvider><App /></AuthProvider></MemoryRouter>);
const registerCalls = (calls: Call[]) => calls.filter((c) => c.url.endsWith('/auth/register'));
afterEach(() => vi.unstubAllGlobals());

async function fill(over: Partial<Record<'name' | 'email' | 'pw' | 'confirm', string>> = {}) {
  const v = { name: 'Ada Lovelace', email: 'ada@example.com', pw: 'correct horse battery', confirm: 'correct horse battery', ...over };
  await userEvent.type(await screen.findByLabelText('Display name'), v.name);
  await userEvent.type(screen.getByLabelText('Email'), v.email);
  await userEvent.type(screen.getByLabelText('Password'), v.pw);
  if (v.confirm) await userEvent.type(screen.getByLabelText('Confirm password'), v.confirm);
}

describe('password visibility toggles', () => {
  it('toggle each field independently, keep the typed value, and are real labelled buttons', async () => {
    start();
    renderRegister();
    await fill({ pw: 'secret-one-123', confirm: 'secret-two-456' });
    const pw = screen.getByLabelText('Password') as HTMLInputElement;
    const confirm = screen.getByLabelText('Confirm password') as HTMLInputElement;
    expect(pw).toHaveAttribute('type', 'password');
    expect(confirm).toHaveAttribute('type', 'password');

    const showPw = screen.getByRole('button', { name: 'Show password' });
    expect(showPw).toHaveAttribute('type', 'button'); // never submits the form
    await userEvent.click(showPw);
    expect(pw).toHaveAttribute('type', 'text');
    expect(confirm).toHaveAttribute('type', 'password'); // independent
    expect(pw.value).toBe('secret-one-123'); // value untouched
    expect(screen.getByRole('button', { name: 'Hide password' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Show confirm password' }));
    expect(confirm).toHaveAttribute('type', 'text');
    expect(confirm.value).toBe('secret-two-456');
    await userEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(pw).toHaveAttribute('type', 'password');
    expect(confirm).toHaveAttribute('type', 'text'); // still shown
  });

  it('works from the keyboard', async () => {
    start();
    renderRegister();
    const pw = (await screen.findByLabelText('Password')) as HTMLInputElement;
    await userEvent.click(pw);
    await userEvent.tab(); // the toggle is the next stop after its input
    expect(screen.getByRole('button', { name: 'Show password' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(pw).toHaveAttribute('type', 'text');
  });

  it('is also on the login form', async () => {
    start();
    render(<MemoryRouter initialEntries={['/login']}><AuthProvider><App /></AuthProvider></MemoryRouter>);
    const pw = await screen.findByLabelText('Password');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(pw).toHaveAttribute('type', 'text');
  });
});

describe('registration form', () => {
  it('blocks a mismatch with an inline error and never calls the API', async () => {
    const calls = start();
    renderRegister();
    await fill({ confirm: 'something else entirely' });
    expect(screen.queryByText('Passwords do not match')).not.toBeInTheDocument(); // not while still typing
    await userEvent.tab(); // leave the confirm field
    await userEvent.tab();
    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByLabelText('Confirm password')).toHaveAttribute('aria-invalid', 'true');
    expect(registerCalls(calls)).toHaveLength(0);
  });

  it('requires the confirmation and the minimum length', async () => {
    const calls = start();
    renderRegister();
    await fill({ pw: 'short', confirm: '' });
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Use at least 10 characters')).toBeInTheDocument();
    expect(screen.getByText('Confirm your password')).toBeInTheDocument();
    expect(registerCalls(calls)).toHaveLength(0);
  });

  it('shows the password rule as met (in words, not only colour) once long enough', async () => {
    start();
    renderRegister();
    await userEvent.type(await screen.findByLabelText('Password'), 'long enough password');
    expect(screen.getByText(/at least 10 characters — met/i)).toBeInTheDocument();
  });

  it('registers with the confirmation sent to the server, then enters the dashboard', async () => {
    const calls = start(() => ({ status: 201, body: { user: { id: '1', email: 'ada@example.com', displayName: 'Ada Lovelace', role: 'free', createdAt: '2026-01-01', access: { tier: 'free', premium: false } } } }));
    renderRegister();
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(registerCalls(calls)).toHaveLength(1));
    expect(registerCalls(calls)[0]!.body).toMatchObject({ displayName: 'Ada Lovelace', email: 'ada@example.com', password: 'correct horse battery', confirmPassword: 'correct horse battery' });
    expect(await screen.findByRole('heading', { name: /welcome, ada lovelace/i })).toBeInTheDocument();
  });

  it('shows the server\'s own field errors (the server validates too)', async () => {
    start(() => ({ status: 400, body: { error: { code: 'BAD_REQUEST', message: 'Validation failed', details: { confirmPassword: 'Passwords do not match' } } } }));
    renderRegister();
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
  });

  it('shows a duplicate-account error without clearing what was typed', async () => {
    start(() => ({ status: 409, body: { error: { code: 'CONFLICT', message: 'An account with this email already exists' } } }));
    renderRegister();
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('An account with this email already exists')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.com');
    expect(screen.getByLabelText('Password')).toHaveValue('correct horse battery');
  });
});
