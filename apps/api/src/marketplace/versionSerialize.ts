import type { FileRow } from './purchaseRepo.js';
import { serializeAdminFile, serializeBuyerFile } from './purchaseSerialize.js';
import type { VersionRow } from './versionRepo.js';

const day = (d: Date) => d.toISOString().slice(0, 10);

/** What anyone may read about a release. */
export const serializePublicVersion = (v: VersionRow, isLatest: boolean) => ({
  id: v.id, version: v.version, releaseDate: day(v.release_date), releaseNotes: v.release_notes, platformNotes: v.platform_notes,
  status: v.status as 'published' | 'withdrawn', isLatest, publishedAt: v.published_at,
});
/** The owner's view of a release adds its downloadable files (names and sizes only). Withdrawn releases list none. */
export const serializeOwnerVersion = (v: VersionRow, isLatest: boolean, files: FileRow[]) => ({
  ...serializePublicVersion(v, isLatest), files: v.status === 'published' ? files.map(serializeBuyerFile) : [],
});
export const serializeAdminVersion = (v: VersionRow, isLatest: boolean, files: FileRow[]) => ({
  ...serializePublicVersion(v, isLatest), status: v.status, withdrawNote: v.withdraw_note, withdrawnAt: v.withdrawn_at, createdAt: v.created_at, files: files.map(serializeAdminFile),
});
