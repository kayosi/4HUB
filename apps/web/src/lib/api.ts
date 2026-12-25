export const SUSPENDED_EVENT = '4hub:suspended';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, string>,
    public readonly requestId?: string,
  ) {
    super(message);
  }
}

/** What failed, in the person's words. Used when the server's own reply cannot say (network and server faults). */
const OPERATIONS: [string, RegExp, string][] = [
  ['POST', /^\/admin\/signals$/, 'We couldn’t publish your signal.'],
  ['POST', /^\/admin\/signals\/[^/]+\/images/, 'We couldn’t upload your chart image.'],
  ['*', /^\/admin\/signals/, 'We couldn’t update the signal.'],
  ['*', /^\/journal/, 'We couldn’t save your journal changes.'],
  ['*', /^\/billing/, 'We couldn’t complete that billing step.'],
  ['*', /^\/rooms\/[^/]+\/messages/, 'We couldn’t send your message.'],
  ['*', /^\/auth/, 'We couldn’t complete that account request.'],
  ['*', /^\/me/, 'We couldn’t save your account changes.'],
  ['*', /^\/marketplace/, 'We couldn’t complete that marketplace action.'],
];
const operation = (method: string, path: string) =>
  method === 'GET' ? undefined : OPERATIONS.find(([m, re]) => (m === '*' || m === method) && re.test(path.split('?')[0]!))?.[2];

/** For replies that are not from our API at all (a proxy or host error page, or the API being down behind one). */
function fallback(status: number): string {
  if (status === 413) return 'That upload is larger than the server accepts. Choose a smaller file.';
  if (status === 429) return 'Too many attempts in a short time. Wait a minute, then try again.';
  if (status >= 500) return `The 4HUB server is not responding properly (error ${status}). Please try again shortly.`;
  return `The request was refused (error ${status}).`;
}

export async function api<T = void>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? 'GET',
      credentials: 'include',
      // FormData (image uploads) sets its own multipart boundary header.
      headers: opts.body !== undefined && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body === undefined ? undefined : opts.body instanceof FormData ? opts.body : JSON.stringify(opts.body),
    });
  } catch {
    const what = operation(opts.method ?? 'GET', path);
    // A write whose reply was lost may still have happened: say so instead of claiming it failed.
    throw new ApiError(0, 'NETWORK', `Unable to reach the server. Check your connection and try again.${what ? ' If you were saving something, check whether it saved before repeating it.' : ''}`);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error;
    // A suspended account is refused on every request. Tell the app once, so it can show the reason (a failed sign-in shows it inline).
    if (res.status === 403 && e?.code === 'ACCOUNT_SUSPENDED' && path !== '/auth/login') {
      window.dispatchEvent(new CustomEvent(SUSPENDED_EVENT, { detail: { message: e.message, ...(e.details ?? {}) } }));
    }
    let message: string = e?.message ?? fallback(res.status);
    if (res.status >= 500) {
      const what = operation(opts.method ?? 'GET', path);
      if (what) message = `${what} ${message}`;
      if (e?.requestId) message = `${message} Reference: ${String(e.requestId).slice(0, 8)}`;
    }
    throw new ApiError(res.status, e?.code ?? 'UNKNOWN', message, e?.details, e?.requestId);
  }
  return data as T;
}
