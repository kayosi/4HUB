import { deliver, get, multipart, row, send, type Ctx } from './helpers.js';
import { createProduct, upload, type Product } from './marketplace-helpers.js';

/** Bytes that look like a compiled MetaTrader 4 expert (not a program, not text). */
export const EX4 = Buffer.concat([Buffer.from([0x40, 0x01, 0x00, 0x00]), Buffer.from('compiled-expert-advisor-bytes-0123456789'.repeat(8))]);
export const EX4_B = Buffer.concat([Buffer.from([0x40, 0x01, 0x00, 0x00]), Buffer.from('a-different-expert-advisor-file-9876543210'.repeat(8))]);

export const uploadFiles = (ctx: Ctx, productId: string, files: { data: Buffer; name: string }[], cookie: string | null = ctx.cookies.admin) => {
  const m = multipart(files.map((f) => ({ ...f, type: 'application/octet-stream' })));
  return ctx.app.inject({ method: 'POST', url: `/api/admin/marketplace/products/${productId}/files`, payload: m.payload, headers: { ...m.headers, ...(cookie ? { cookie } : {}) } });
};

interface FileView { id: string; name: string; sizeBytes: number }
export interface ForSale extends Product { fileId: string; fileName: string }

/** A published, available product with one image and one downloadable file. Paid (KES 2,500) unless pricing is overridden. */
export async function forSale(ctx: Ctx, over: Record<string, unknown> = {}, file: { data: Buffer; name: string } = { data: EX4, name: 'Trend Rider.ex4' }): Promise<ForSale> {
  const p = await createProduct(ctx, { pricing: 'paid', priceMinor: 250000, availability: 'available', ...over });
  const img = await upload(ctx, p.id);
  if (img.statusCode !== 201) throw new Error(`image upload failed ${img.body}`);
  const up = await uploadFiles(ctx, p.id, [file]);
  if (up.statusCode !== 201) throw new Error(`file upload failed ${up.statusCode} ${up.body}`);
  const pub = await send(ctx, 'POST', `/api/admin/marketplace/products/${p.id}/publish`, ctx.cookies.admin);
  if (pub.statusCode !== 200) throw new Error(`publish failed ${pub.body}`);
  const files = up.json().files as (FileView & { sha256: string })[];
  return { ...(pub.json().product as Product), fileId: files[0]!.id, fileName: files[0]!.name };
}

export const buy = (ctx: Ctx, cookie: string | undefined, slug: string, body: Record<string, unknown> = { provider: 'mock' }) =>
  ctx.app.inject({ method: 'POST', url: `/api/marketplace/products/${slug}/purchase`, headers: cookie ? { cookie } : {}, payload: body });

export const download = (ctx: Ctx, cookie: string | undefined, slug: string, fileId: string) => get(ctx, `/api/marketplace/products/${slug}/files/${fileId}/download`, cookie);

/** Starts a paid purchase and returns the ids needed to settle it. */
export async function startBuy(ctx: Ctx, cookie: string, slug: string, body: Record<string, unknown> = { provider: 'mock' }) {
  const res = await buy(ctx, cookie, slug, body);
  if (res.statusCode !== 201) throw new Error(`purchase failed ${res.statusCode} ${res.body}`);
  const paymentId = res.json().payment.id as string;
  const ref = (await row<{ provider_reference: string }>(ctx, 'select provider_reference from payments where id = $1', [paymentId]))[0]!.provider_reference;
  return { res, paymentId, reference: ref, purchaseId: res.json().purchase.id as string };
}

/** The provider settles the payment and its signed webhook reaches us. */
export async function settle(ctx: Ctx, reference: string, outcome: 'succeeded' | 'failed' | 'cancelled' = 'succeeded') {
  const evt = ctx.mock.settle(reference, outcome);
  const res = await deliver(ctx, evt);
  return { evt, res };
}

/** Buy and pay in full. */
export async function buyAndPay(ctx: Ctx, cookie: string, slug: string) {
  const s = await startBuy(ctx, cookie, slug);
  return { ...s, ...(await settle(ctx, s.reference)) };
}

/** A minimal ZIP writer (stored entries). Only the table of contents matters to the upload rules. */
export function zip(entries: { name: string; data?: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const data = e.data ?? Buffer.from('content');
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    const c = Buffer.alloc(46 + name.length);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    name.copy(c, 46);
    parts.push(local, data); central.push(c);
    offset += local.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

// ---------------------------------------------------------------------------------------------------- versions
export const isoDay = (ctx: Ctx, daysAgo = 0) => new Date(ctx.clock.now().getTime() - daysAgo * 86_400_000).toISOString().slice(0, 10);
export const V = '/api/admin/marketplace';

export const newVersion = (ctx: Ctx, productId: string, over: Record<string, unknown> = {}, cookie: string | null = ctx.cookies.admin) =>
  ctx.app.inject({
    method: 'POST', url: `${V}/products/${productId}/versions`, headers: cookie ? { cookie } : {},
    payload: { version: '1.1.0', releaseDate: isoDay(ctx, 5), releaseNotes: 'Bug fixes and a new trailing stop.', platformNotes: 'MetaTrader 4 build 1400 or newer', ...over },
  });

export const uploadVersionFiles = (ctx: Ctx, versionId: string, files: { data: Buffer; name: string }[], cookie: string | null = ctx.cookies.admin) => {
  const m = multipart(files.map((f) => ({ ...f, type: 'application/octet-stream' })));
  return ctx.app.inject({ method: 'POST', url: `${V}/versions/${versionId}/files`, payload: m.payload, headers: { ...m.headers, ...(cookie ? { cookie } : {}) } });
};

export interface Released { id: string; version: string; fileId: string; fileName: string }
/** A draft version with one file, optionally published. */
export async function release(ctx: Ctx, productId: string, over: Record<string, unknown> = {}, o: { publish?: boolean; file?: { data: Buffer; name: string } } = {}): Promise<Released> {
  const c = await newVersion(ctx, productId, over);
  if (c.statusCode !== 201) throw new Error(`version create failed ${c.statusCode} ${c.body}`);
  const id = c.json().version.id as string;
  const up = await uploadVersionFiles(ctx, id, [o.file ?? { data: EX4_B, name: `Rider ${String(over.version ?? '1.1.0')}.ex4` }]);
  if (up.statusCode !== 201) throw new Error(`version upload failed ${up.statusCode} ${up.body}`);
  if (o.publish !== false) {
    const pub = await send(ctx, 'POST', `${V}/versions/${id}/publish`, ctx.cookies.admin);
    if (pub.statusCode !== 200) throw new Error(`version publish failed ${pub.statusCode} ${pub.body}`);
  }
  const f = up.json().version.files[0] as { id: string; name: string };
  return { id, version: String(over.version ?? '1.1.0'), fileId: f.id, fileName: f.name };
}
export const versionsOf = (ctx: Ctx, slug: string, cookie?: string) => get(ctx, `/api/marketplace/products/${slug}/versions`, cookie);
