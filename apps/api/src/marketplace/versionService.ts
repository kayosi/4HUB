import type { Db } from '../db/index.js';
import { withTransaction } from '../db/index.js';
import { AppError, badRequest, conflict, notFound } from '../errors.js';
import { audit } from '../billing/repo.js';
import { getProductById } from './repo.js';
import { listVersionFiles } from './purchaseRepo.js';
import * as repo from './versionRepo.js';
import type { VersionRow } from './versionRepo.js';

const pgCode = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;
const DAY_MS = 86_400_000;
/** "v1.2" and "1.2" are the same release. */
const canon = (v: string) => v.trim().toLowerCase().replace(/^v/, '');

export interface NewVersion { version: string; releaseDate: Date; releaseNotes: string; platformNotes: string }
export interface VersionPatch { version?: string; releaseDate?: Date; releaseNotes?: string; platformNotes?: string }

/**
 * Lifecycle of a release: draft -> published <-> withdrawn. While a version is a DRAFT everything about it (number, date, notes, files) can
 * change. Once published, its number, date and files are frozen so what buyers downloaded stays what it was; only the notes can be corrected.
 * To replace a file, withdraw the version and publish a new one. "Superseded" is not a state: it is a published version that is not the latest.
 */
export class MarketplaceVersions {
  constructor(private readonly db: Db, private readonly now: () => Date) {}

  private async product(productId: string) {
    const p = await getProductById(this.db, productId);
    if (!p) throw notFound('Product not found');
    return p;
  }
  async load(versionId: string): Promise<VersionRow> {
    const v = await repo.getVersion(this.db, versionId);
    if (!v) throw notFound('Version not found');
    return v;
  }
  private checkDate(d: Date) {
    if (d.getTime() > this.now().getTime() + DAY_MS) throw badRequest('The release date cannot be in the future', { releaseDate: 'The release date cannot be in the future' });
  }
  private async checkUnique(productId: string, version: string, exceptId?: string) {
    const dup = (await repo.listVersions(this.db, productId)).find((v) => v.id !== exceptId && canon(v.version) === canon(version));
    if (dup) throw new AppError(409, 'VERSION_EXISTS', `Version ${dup.version} already exists for this product`, { version: 'This version already exists' });
  }

  async create(adminId: string, productId: string, v: NewVersion): Promise<VersionRow> {
    await this.product(productId);
    this.checkDate(v.releaseDate);
    await this.checkUnique(productId, v.version);
    try {
      const row = await repo.insertVersion(this.db, { productId, ...v, createdBy: adminId, now: this.now() });
      await audit(this.db, { actorId: adminId, action: 'marketplace.version.created', entityType: 'marketplace_version', entityId: row.id, data: { productId, version: row.version } });
      return row;
    } catch (e) {
      if (pgCode(e) === '23505') throw new AppError(409, 'VERSION_EXISTS', 'This version already exists for this product', { version: 'This version already exists' });
      throw e;
    }
  }

  async update(adminId: string, versionId: string, patch: VersionPatch): Promise<VersionRow> {
    const v = await this.load(versionId);
    const locksNumber = patch.version !== undefined || patch.releaseDate !== undefined;
    if (locksNumber && v.status !== 'draft')
      throw new AppError(409, 'VERSION_LOCKED', 'The version number and release date cannot change once published. Only the notes can be edited.');
    if (patch.releaseDate) this.checkDate(patch.releaseDate);
    if (patch.version !== undefined) await this.checkUnique(v.product_id, patch.version, v.id);
    let row: VersionRow | undefined;
    try { row = await repo.updateVersion(this.db, v.id, patch); } catch (e) {
      if (pgCode(e) === '23505') throw new AppError(409, 'VERSION_EXISTS', 'This version already exists for this product', { version: 'This version already exists' });
      throw e;
    }
    await audit(this.db, { actorId: adminId, action: 'marketplace.version.updated', entityType: 'marketplace_version', entityId: v.id, data: { productId: v.product_id, fields: Object.keys(patch) } });
    return row!;
  }

  /** draft or withdrawn -> published. Needs at least one file. Repeating it is harmless. */
  async publish(adminId: string, versionId: string): Promise<VersionRow> {
    const v = await this.load(versionId);
    if (v.status === 'published') return v;
    if ((await listVersionFiles(this.db, v.id)).length === 0) throw new AppError(409, 'VERSION_NO_FILES', 'Add at least one file before publishing this version');
    const at = this.now();
    return withTransaction(this.db, async (tx) => {
      const row = await repo.transitionVersion(tx, v.id, { from: ['draft', 'withdrawn'], to: 'published', at });
      if (!row) throw conflict('This version was changed by someone else. Reload and try again.');
      const shown = await repo.syncProductVersion(tx, v.product_id);
      await audit(tx, { actorId: adminId, action: 'marketplace.version.published', entityType: 'marketplace_version', entityId: v.id, data: { productId: v.product_id, version: v.version, from: v.status, listingVersion: shown } });
      return row;
    });
  }

  /** published -> withdrawn. Nobody can download it any more; owners still see it in the history. Repeating it is harmless. */
  async withdraw(adminId: string, versionId: string, note: string): Promise<VersionRow> {
    const v = await this.load(versionId);
    if (v.status === 'withdrawn') return v;
    if (v.status !== 'published') throw conflict('Only a published version can be withdrawn');
    const at = this.now();
    return withTransaction(this.db, async (tx) => {
      const row = await repo.transitionVersion(tx, v.id, { from: ['published'], to: 'withdrawn', at, note });
      if (!row) throw conflict('This version was changed by someone else. Reload and try again.');
      const shown = await repo.syncProductVersion(tx, v.product_id);
      await audit(tx, { actorId: adminId, action: 'marketplace.version.withdrawn', entityType: 'marketplace_version', entityId: v.id, data: { productId: v.product_id, version: v.version, note, listingVersion: shown } });
      return row;
    });
  }

  /** Only a draft can be deleted (nobody has ever been able to download it). The caller removes the stored files. */
  async remove(adminId: string, versionId: string): Promise<VersionRow> {
    const v = await this.load(versionId);
    if (v.status !== 'draft') throw new AppError(409, 'VERSION_LOCKED', 'Only a draft can be deleted. Withdraw a published version instead.');
    await repo.deleteVersion(this.db, v.id);
    await audit(this.db, { actorId: adminId, action: 'marketplace.version.deleted', entityType: 'marketplace_version', entityId: v.id, data: { productId: v.product_id, version: v.version } });
    return v;
  }

  /** Files can only be added to or removed from a draft. */
  async requireDraft(versionId: string): Promise<VersionRow> {
    const v = await this.load(versionId);
    if (v.status !== 'draft') throw new AppError(409, 'VERSION_LOCKED', 'Files can only change while the version is a draft. Withdraw it and publish a new version to replace a file.');
    return v;
  }
}
