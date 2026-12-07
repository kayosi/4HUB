import type { AdminFile, BuyerFile } from './purchases';

export type VersionStatus = 'draft' | 'published' | 'withdrawn';
export interface Version {
  id: string; version: string; releaseDate: string; releaseNotes: string; platformNotes: string; status: 'published' | 'withdrawn'; isLatest: boolean;
  publishedAt: string | null; files?: BuyerFile[];
}
export interface VersionList { owned: boolean; versions: Version[] }
export interface AdminVersion extends Omit<Version, 'status' | 'files'> {
  status: VersionStatus; withdrawNote: string | null; withdrawnAt: string | null; createdAt: string; files: AdminFile[];
}

/** The release date is a calendar day (UTC), so it is formatted in UTC: it must not shift a day in other time zones. */
export const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const VERSION_LABEL: Record<VersionStatus, string> = { draft: 'Draft', published: 'Published', withdrawn: 'Withdrawn' };
export const versionTone = (s: VersionStatus) => (s === 'published' ? 'result-positive' : s === 'withdrawn' ? 'result-negative' : '');
