import { ApiError } from './api';

export type LicenseStatus = 'active' | 'expired' | 'suspended' | 'revoked';
export interface License {
  id: string; licenseKey: string; status: LicenseStatus; reasonCode: 'refunded' | 'admin' | null; issuedAt: string; expiresAt: string | null;
  lastValidatedAt: string | null; product: { slug: string; name: string; version: string; platform: string };
}
export interface AdminLicense extends License {
  storedStatus: LicenseStatus; note: string | null; validationCount: number; suspendedAt: string | null; revokedAt: string | null;
  purchaseId: string; purchaseStatus: string; user: { id: string; email: string; name: string }; productId: string;
}
export interface AdminLicensePage { licenses: AdminLicense[]; total: number; limit: number; offset: number; hasMore: boolean }

export const LICENSE_STATUSES: { id: LicenseStatus; label: string }[] = [
  { id: 'active', label: 'Active' }, { id: 'expired', label: 'Expired' }, { id: 'suspended', label: 'Suspended' }, { id: 'revoked', label: 'Revoked' },
];
export const licenseLabel = (s: LicenseStatus) => LICENSE_STATUSES.find((x) => x.id === s)!.label;
export const licenseTone = (s: LicenseStatus) => (s === 'active' ? 'result-positive' : s === 'expired' ? '' : 'result-negative');

/** What the owner should understand about a licence that is not working. Never an administrator's own words. */
export function licenseExplanation(l: Pick<License, 'status' | 'reasonCode'>): string | null {
  switch (l.status) {
    case 'active': return null;
    case 'expired': return 'This licence has expired, so your bot will not validate. Contact support if you think this is a mistake.';
    case 'suspended': return 'This licence is temporarily suspended, so your bot will not validate. Contact support for details.';
    case 'revoked': return l.reasonCode === 'refunded'
      ? 'This licence was revoked because the purchase was refunded.'
      : 'This licence has been revoked. Contact support if you think this is a mistake.';
  }
}

export function licenseError(e: unknown): string {
  if (!(e instanceof ApiError)) return 'Something went wrong. Please try again.';
  if (e.code === 'CONFLICT') return e.message;
  return e.message;
}
