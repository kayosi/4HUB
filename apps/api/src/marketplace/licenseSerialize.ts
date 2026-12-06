import type { AdminLicenseView, LicenseView } from './licenseRepo.js';
import { effectiveStatus } from './licenseService.js';

/** The owner's view: their key, what it is for and whether it works. No ids of purchases or users, no administrator notes. */
export const serializeMemberLicense = (l: LicenseView, now: Date) => ({
  id: l.id,
  licenseKey: l.license_key,
  status: effectiveStatus(l, now),
  /** Fixed vocabulary only (e.g. "refunded"); an administrator's own wording is never shown to the owner. */
  reasonCode: l.reason_code,
  issuedAt: l.issued_at,
  expiresAt: l.expires_at,
  lastValidatedAt: l.last_validated_at,
  product: { slug: l.product_slug, name: l.product_name, version: l.product_version, platform: l.product_platform },
});

/** The administrator's view adds who owns it, the purchase behind it and the notes. */
export const serializeAdminLicense = (l: AdminLicenseView, now: Date) => ({
  ...serializeMemberLicense(l, now),
  storedStatus: l.status,
  note: l.status_note,
  validationCount: l.validation_count,
  suspendedAt: l.suspended_at,
  revokedAt: l.revoked_at,
  purchaseId: l.purchase_id,
  purchaseStatus: l.purchase_status,
  user: { id: l.user_id, email: l.user_email, name: l.user_name },
  productId: l.product_id,
});
