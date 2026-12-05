import type { FileRow, HistoryRow, PurchaseRow } from './purchaseRepo.js';

/** What a buyer sees about a file: a name and a size. Never the storage key, the checksum, the extension rules or any path. */
export const serializeBuyerFile = (f: FileRow) => ({ id: f.id, name: f.file_name, sizeBytes: f.size_bytes });

/** What an administrator sees (adds the checksum so they can confirm an upload is the file they meant). */
export const serializeAdminFile = (f: FileRow) => ({ ...serializeBuyerFile(f), extension: f.extension, sha256: f.sha256, createdAt: f.created_at });

export const serializePurchase = (p: PurchaseRow) => ({
  id: p.id, status: p.status, source: p.source, amountMinor: p.amount_minor, currency: p.currency,
  createdAt: p.created_at, completedAt: p.completed_at, revokedAt: p.revoked_at,
  /** Why access ended (e.g. "refunded"); a fixed vocabulary, never free text. */
  revokeReason: p.revoke_reason,
  hasAccess: p.status === 'completed' && !p.revoked_at,
  product: { id: p.product_id, slug: p.product_snapshot.slug, name: p.product_snapshot.name, version: p.product_snapshot.version, platform: p.product_snapshot.platform, kind: p.product_snapshot.kind },
});

export const serializeHistoryItem = (p: HistoryRow, files: FileRow[], stats: { count: number; last: Date | null }) => ({
  ...serializePurchase(p),
  paymentId: p.payment_id,
  paymentStatus: p.payment_status,
  /** Whether the public listing page still exists (archived listings are gone, but buyers keep their files). */
  listed: p.product_status === 'published',
  // Files are listed only while the member is entitled; a refunded or pending purchase shows none.
  files: p.status === 'completed' && !p.revoked_at ? files.map(serializeBuyerFile) : [],
  downloadCount: stats.count, lastDownloadedAt: stats.last,
});
