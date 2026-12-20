import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';

export interface Call { path: string; method: string; body: unknown; url: string }
type Reply = unknown | { status: number; body: unknown };
export type Handler = (c: Call) => Reply | undefined;

export const USER = (over: Record<string, unknown> = {}) => ({
  user: { id: 'u1', email: 'ada@example.com', displayName: 'Ada Lovelace', role: 'free', createdAt: '2026-01-01', access: { tier: 'free', premium: false }, ...over },
});

/** Stubs fetch. `handler` answers API routes (path without /api and without the query); anything it does not answer is an empty 200. `user: null` = a visitor. */
export function mockApi(handler: Handler, user: ReturnType<typeof USER> | null = USER()) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^\/api/, '').split('?')[0]!;
    const body = init?.body instanceof FormData ? init.body : init?.body ? JSON.parse(String(init.body)) : undefined;
    const call: Call = { path, method: init?.method ?? 'GET', body, url: String(url) };
    calls.push(call);
    let reply: Reply | undefined;
    if (path === '/me') reply = user ? user : { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'x' } } };
    else reply = handler(call);
    const r = (reply !== undefined && typeof reply === 'object' && reply !== null && 'status' in reply && 'body' in reply ? reply : { status: 200, body: reply ?? {} }) as { status: number; body: unknown };
    return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response;
  }));
  return calls;
}
export const renderApp = (path: string) => render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
export const apiError = (status: number, code: string, message: string, details?: Record<string, string>) => ({ status, body: { error: { code, message, details } } });
