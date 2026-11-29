import { JPEG, PNG, multipart, send, type Ctx } from './helpers.js';

export const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(16)]);
export { JPEG, PNG };

let n = 0;
/** A valid product payload (always a free product by default). Override any field. */
export const payload = (over: Record<string, unknown> = {}) => {
  n += 1;
  return {
    name: `Test Robot ${n}`,
    summary: 'A reliable automated strategy for testing.',
    description: 'Detailed description of how this robot trades and manages risk on the platform.',
    platform: 'mt4', kind: 'expert_advisor', category: 'scalping', version: '1.0.0', publisher: 'Test Studio', pricing: 'free',
    ...over,
  };
};

export interface Product { id: string; slug: string; status: string; [k: string]: unknown }
export const createProduct = async (ctx: Ctx, over: Record<string, unknown> = {}): Promise<Product> => {
  const res = await send(ctx, 'POST', '/api/admin/marketplace/products', ctx.cookies.admin, payload(over));
  if (res.statusCode !== 201) throw new Error(`create failed ${res.statusCode} ${res.body}`);
  return res.json().product as Product;
};

/**
 * Uploads images as an administrator by default. Pass `null` to upload with NO session (a visitor). `undefined` would trigger the
 * default parameter and silently use the administrator, which would make a "visitor" test prove nothing.
 */
export const upload = (ctx: Ctx, productId: string, files: { data: Buffer; name?: string; type?: string }[] = [{ data: PNG }], cookie: string | null = ctx.cookies.admin) => {
  const m = multipart(files);
  return ctx.app.inject({ method: 'POST', url: `/api/admin/marketplace/products/${productId}/images`, payload: m.payload, headers: { ...m.headers, ...(cookie ? { cookie } : {}) } });
};

/** Creates a product with one image and publishes it. */
export const publishedProduct = async (ctx: Ctx, over: Record<string, unknown> = {}): Promise<Product> => {
  const p = await createProduct(ctx, over);
  const up = await upload(ctx, p.id);
  if (up.statusCode !== 201) throw new Error(`upload failed ${up.statusCode} ${up.body}`);
  const res = await send(ctx, 'POST', `/api/admin/marketplace/products/${p.id}/publish`, ctx.cookies.admin);
  if (res.statusCode !== 200) throw new Error(`publish failed ${res.statusCode} ${res.body}`);
  return res.json().product as Product;
};
