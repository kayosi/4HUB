/**
 * Read-only boundary to MT5. A browser or this server cannot talk to a MetaTrader terminal directly, so 4HUB calls a separate
 * "bridge" service that logs in with the INVESTOR password. The contract is in docs/trading-academy.md. No method here can trade
 * or move money. No bridge ships with 4HUB: without one configured, nothing can be connected and the app says so.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';

export interface Credentials { login: string; server: string; investorPassword: string }

const decimal = z.string().regex(/^-?\d{1,12}(\.\d{1,12})?$/);
const minor = z.number().int().min(-2_000_000_000).max(2_000_000_000);
const time = z.iso.datetime().transform((v) => new Date(v).toISOString());

export const accountSchema = z.object({
  login: z.string(), server: z.string(), accountType: z.enum(['demo', 'real', 'contest']),
  /** True only when the terminal reports that this login may NOT trade (MT5 trade_allowed = false). */
  readOnly: z.boolean(), currency: z.string().length(3), balanceMinor: minor, equityMinor: minor,
  tradeCount: z.number().int().min(0), openPositions: z.number().int().min(0),
});
export const snapshotSchema = accountSchema.extend({
  asOf: time,
  deals: z.array(z.object({
    ticket: z.string().min(1).max(40), positionId: z.string().max(40).nullable(), time, type: z.enum(['buy', 'sell', 'balance', 'other']),
    entry: z.enum(['in', 'out', 'inout', 'out_by']).nullable(), profitMinor: minor, commissionMinor: minor, swapMinor: minor, feeMinor: minor,
  })).max(20_000),
  positions: z.array(z.object({
    positionId: z.string().min(1).max(40), symbol: z.string().min(1).max(32), direction: z.enum(['buy', 'sell']), openedAt: time, closedAt: time.nullable(),
    volume: decimal, entryPrice: decimal, exitPrice: decimal.nullable(), stopLoss: decimal.nullable(), takeProfit: decimal.nullable(),
    stopHistory: z.array(z.object({ at: time, stopLoss: decimal.nullable() })).max(2000), stopHistoryComplete: z.boolean(),
    tickSize: decimal.nullable(), tickValue: decimal.nullable(),
  })).max(5000),
  equity: z.array(z.object({ at: time, balanceMinor: minor, equityMinor: minor })).max(50_000),
});
export type AccountInfo = z.infer<typeof accountSchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;

export interface Mt5Gateway {
  verify(c: Credentials): Promise<AccountInfo>;
  snapshot(c: Credentials, since: Date): Promise<Snapshot>;
}

export class Mt5Error extends Error {}

export function httpBridge(url: string, token: string): Mt5Gateway {
  const call = async <T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> => {
    let res: Response;
    try {
      res = await fetch(new URL(path, url), {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000), redirect: 'error',
      });
    } catch { throw new Mt5Error('The MT5 service could not be reached.'); }
    if (res.status === 401 || res.status === 403) throw new Mt5Error('The MT5 service refused the request.');
    if (res.status === 422) throw new Mt5Error('MT5 rejected that account number, server or investor password.');
    if (!res.ok) throw new Mt5Error('The MT5 service reported an error.');
    const parsed = schema.safeParse(await res.json().catch(() => null));
    // Never include the response or the request in the error: both can hold account data.
    if (!parsed.success) throw new Mt5Error('The MT5 service sent data in an unexpected form.');
    return parsed.data;
  };
  return {
    verify: (c) => call('v1/account/verify', c, accountSchema),
    snapshot: (c, since) => call('v1/account/snapshot', { ...c, since: since.toISOString() }, snapshotSchema),
  };
}

/** AES-256-GCM. The row id is bound as associated data, so a ciphertext cannot be moved to another challenge. */
export function seal(key: string, rowId: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), iv);
  c.setAAD(Buffer.from(rowId));
  const data = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return `v1.${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${data.toString('base64')}`;
}
export function unseal(key: string, rowId: string, sealed: string): string {
  const [, iv, tag, data] = sealed.split('.');
  const d = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64'), Buffer.from(iv!, 'base64'), { authTagLength: 16 });
  d.setAAD(Buffer.from(rowId));
  d.setAuthTag(Buffer.from(tag!, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data!, 'base64')), d.final()]).toString('utf8');
}
