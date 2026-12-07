import { ApiError } from './api';
import { formatMoney } from './billing';

export type PurchaseStatus = 'pending' | 'completed' | 'failed' | 'cancelled' | 'refunded';
export interface BuyerFile { id: string; name: string; sizeBytes: number }
export interface PurchaseView {
  id: string; status: PurchaseStatus; source: 'payment' | 'free'; amountMinor: number; currency: string; createdAt: string;
  completedAt: string | null; revokedAt: string | null; revokeReason: string | null; hasAccess: boolean;
  product: { id: string; slug: string; name: string; version: string; platform: string; kind: string };
}
export interface PurchaseItem extends PurchaseView {
  paymentId: string | null; paymentStatus: string | null; listed: boolean; files: BuyerFile[]; downloadCount: number; lastDownloadedAt: string | null;
}
export interface PurchasePage { purchases: PurchaseItem[]; total: number; limit: number; offset: number; hasMore: boolean }
export interface ProductAccess { owned: boolean; purchase: PurchaseView | null; pendingPaymentId: string | null; acquirable: boolean; files: BuyerFile[]; downloadsPaused?: boolean }
export interface AdminFile extends BuyerFile { extension: string; sha256: string; createdAt: string }

/** Kinds of file a listing or release may carry (the server inspects every upload; this only saves a round trip). */
export const FILE_EXTENSIONS = ['ex4', 'ex5', 'algo', 'mq4', 'mq5', 'mqh', 'set', 'cs', 'txt', 'md', 'pdf', 'zip'];
export const PURCHASE_LABEL: Record<PurchaseStatus, string> = { pending: 'Awaiting payment', completed: 'Owned', failed: 'Payment failed', cancelled: 'Cancelled', refunded: 'Refunded' };
export const purchaseTone = (s: PurchaseStatus) => (s === 'completed' ? 'result-positive' : s === 'failed' || s === 'cancelled' || s === 'refunded' ? 'result-negative' : '');
export const amountLabel = (p: Pick<PurchaseView, 'source' | 'amountMinor' | 'currency'>) => (p.source === 'free' ? 'Free' : formatMoney(p.amountMinor, p.currency));

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Plain-language messages for the access errors the server can return. */
export function accessMessage(e: unknown): string {
  if (!(e instanceof ApiError)) return 'Something went wrong. Please try again.';
  switch (e.code) {
    case 'PURCHASE_REQUIRED': return 'You no longer have access to this file. If you think this is a mistake, contact support.';
    case 'DOWNLOAD_LIMIT': return 'You have reached the daily download limit for this product. Please try again tomorrow.';
    case 'RATE_LIMITED': return 'Too many requests. Wait a minute and try again.';
    case 'LICENSE_INACTIVE': return 'Your licence for this product is not active, so downloads are paused. Contact support if you think this is a mistake.';
    case 'FILE_UNAVAILABLE': return 'This file is temporarily unavailable. Please contact support.';
    case 'ALREADY_OWNED': return 'You already own this product.';
    case 'PURCHASE_PENDING': return 'You already have a payment in progress for this product.';
    case 'PRODUCT_NOT_AVAILABLE': return 'This product is not available to get right now.';
    case 'UNAUTHENTICATED': return 'Please sign in again.';
    default: return e.message;
  }
}

/** Downloads through the protected endpoint with the member's session, so every error can be shown on the page instead of a raw error screen. */
export async function downloadFile(url: string, fileName: string): Promise<void> {
  let res: Response;
  try { res = await fetch(url, { credentials: 'include' }); } catch { throw new ApiError(0, 'NETWORK', 'Unable to reach the server. Check your connection and try again.'); }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.error?.code ?? 'UNKNOWN', data?.error?.message ?? 'Download failed');
  }
  const href = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = href; a.download = fileName; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
export const buyerDownloadUrl = (slug: string, fileId: string) => `/api/marketplace/products/${encodeURIComponent(slug)}/files/${encodeURIComponent(fileId)}/download`;
export const adminDownloadUrl = (productId: string, fileId: string) => `/api/admin/marketplace/products/${encodeURIComponent(productId)}/files/${encodeURIComponent(fileId)}/download`;
