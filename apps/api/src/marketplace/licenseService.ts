import type { Db } from '../db/index.js';
import { withTransaction } from '../db/index.js';
import { AppError, conflict, notFound } from '../errors.js';
import { audit } from '../billing/repo.js';
import type { PurchaseRow } from './purchaseRepo.js';
import * as repo from './licenseRepo.js';
import type { AdminLicenseView, LicenseRow, LicenseStatus, LicenseView } from './licenseRepo.js';

type Tx = Pick<Db, 'query'>;
const pgCode = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;
const HOUR_MS = 3_600_000;

/**
 * What a licence is worth RIGHT NOW. Pure and in one place, so validation, the member's list and the administrator's list always agree.
 * Order matters: a revoked licence stays revoked; losing the purchase behind a licence also revokes it (belt and braces next to the
 * refund hook); suspension is shown before expiry.
 */
export function effectiveStatus(l: Pick<LicenseView, 'status' | 'expires_at' | 'purchase_status' | 'purchase_revoked_at'>, now: Date): LicenseStatus {
  if (l.status === 'revoked') return 'revoked';
  if (l.purchase_status !== 'completed' || l.purchase_revoked_at) return 'revoked';
  if (l.status === 'suspended') return 'suspended';
  if (l.status === 'expired' || (l.expires_at && l.expires_at <= now)) return 'expired';
  return 'active';
}

export type ValidationResult =
  | { valid: true; status: 'active'; product: string; expiresAt: Date | null }
  | { valid: false; status: 'expired' | 'suspended' | 'revoked'; product: string; expiresAt: Date | null }
  | { valid: false; status: 'invalid' };

export class MarketplaceLicenses {
  constructor(private readonly db: Db, private readonly now: () => Date) {}

  // ------------------------------------------------------------------ issuing
  /**
   * Issues THE licence for a purchase, or returns the one it already has. Refuses unless the purchase really carries an active entitlement,
   * so there is no way to obtain a licence for a pending, failed, cancelled, refunded or duplicate-payment purchase. Everything on the
   * licence is copied from the purchase row, never from a request. Safe to call again and again.
   */
  async issueForPurchase(tx: Tx, purchase: PurchaseRow): Promise<LicenseRow> {
    if (purchase.status !== 'completed' || purchase.revoked_at || !purchase.entitlement_key)
      throw new Error('A licence can only be issued for a purchase that holds an active entitlement');
    const existing = await repo.getLicenseByPurchase(tx, purchase.id);
    if (existing) return existing;
    const license = await repo.insertLicense(tx, { userId: purchase.user_id, productId: purchase.product_id, purchaseId: purchase.id, at: this.now() });
    await audit(tx, { action: 'marketplace.license.issued', entityType: 'marketplace_license', entityId: license.id, data: { purchaseId: purchase.id, productId: purchase.product_id, userId: purchase.user_id } });
    return license;
  }

  /** Licences for purchases made before licensing existed. Idempotent; concurrent callers cannot create two. */
  async ensureForUser(userId: string): Promise<void> {
    for (const p of await repo.listUnlicensedPurchases(this.db, userId)) {
      try {
        await withTransaction(this.db, async (tx) => {
          const row = (await tx.query<PurchaseRow>('select * from marketplace_purchases where id = $1', [p.id])).rows[0];
          if (row) await this.issueForPurchase(tx, row);
        });
      } catch (e) {
        if (pgCode(e) !== '23505') throw e; // someone else issued it first: that is the desired outcome
      }
    }
  }

  /** Called when a purchase is refunded: its licence stops working in the same transaction. Does nothing if there is none. */
  async revokeForPurchase(tx: Tx, purchaseId: string, reasonCode: 'refunded'): Promise<void> {
    const l = await repo.getLicenseByPurchase(tx, purchaseId);
    if (!l || l.status === 'revoked') return;
    const at = this.now();
    const done = await repo.transitionLicense(tx, l.id, { from: ['active', 'suspended', 'expired'], to: 'revoked', reasonCode, note: null, suspendedAt: l.suspended_at, revokedAt: at });
    if (done) await audit(tx, { action: 'marketplace.license.revoked', entityType: 'marketplace_license', entityId: l.id, data: { purchaseId, reason: reasonCode } });
  }

  /**
   * May this member download this product's files, as far as licensing goes? Yes unless they hold licences for it and NONE is currently active
   * (suspended, revoked or expired). Someone with no licence at all is not blocked: a licence is created for every entitlement, so that only
   * happens for entitlements that never carried one. The purchase check itself stays in MarketplacePurchases.authorizeDownload.
   */
  async allowsDownload(userId: string, productId: string): Promise<boolean> {
    const mine = async () => (await repo.listLicensesForUser(this.db, userId)).filter((l) => l.product_id === productId);
    let rows = await mine();
    if (rows.length === 0) { await this.ensureForUser(userId); rows = await mine(); }
    if (rows.length === 0) return true;
    const now = this.now();
    return rows.some((l) => effectiveStatus(l, now) === 'active');
  }

  // ------------------------------------------------------------------ administrator actions
  private async loadAdmin(id: string): Promise<AdminLicenseView> {
    const l = await repo.getLicenseAdmin(this.db, id);
    if (!l) throw notFound('Licence not found');
    return l;
  }

  /** active -> suspended. Repeating it is harmless (returns the licence, writes nothing). A revoked licence cannot be suspended. */
  async suspend(adminId: string, id: string, note: string): Promise<AdminLicenseView> {
    const l = await this.loadAdmin(id);
    if (l.status === 'suspended') return l;
    if (l.status !== 'active') throw conflict('Only an active licence can be suspended');
    await this.change(adminId, l, 'suspended', ['active'], 'marketplace.license.suspended', note);
    return this.loadAdmin(id);
  }

  /** suspended -> active, only while the purchase behind it is still valid. Repeating it is harmless. Revoked is final. */
  async reactivate(adminId: string, id: string, note: string): Promise<AdminLicenseView> {
    const l = await this.loadAdmin(id);
    if (l.status === 'active') return l;
    if (l.status !== 'suspended') throw conflict('Only a suspended licence can be reactivated');
    if (l.purchase_status !== 'completed' || l.purchase_revoked_at) throw conflict('The purchase behind this licence is no longer valid, so it cannot be reactivated');
    await this.change(adminId, l, 'active', ['suspended'], 'marketplace.license.reactivated', note);
    return this.loadAdmin(id);
  }

  /** active or suspended -> revoked. Final: a revoked licence is never brought back (issue access through a new purchase instead). */
  async revoke(adminId: string, id: string, note: string): Promise<AdminLicenseView> {
    const l = await this.loadAdmin(id);
    if (l.status === 'revoked') return l;
    await this.change(adminId, l, 'revoked', ['active', 'suspended', 'expired'], 'marketplace.license.revoked', note);
    return this.loadAdmin(id);
  }

  private async change(adminId: string, l: AdminLicenseView, to: LicenseStatus, from: LicenseStatus[], action: string, note: string): Promise<void> {
    const at = this.now();
    const ok = await withTransaction(this.db, async (tx) => {
      const done = await repo.transitionLicense(tx, l.id, {
        from, to, reasonCode: to === 'active' ? null : 'admin', note: to === 'active' ? null : note,
        suspendedAt: to === 'suspended' ? at : null, revokedAt: to === 'revoked' ? at : null,
      });
      if (!done) return false;
      await audit(tx, { actorId: adminId, action, entityType: 'marketplace_license', entityId: l.id, data: { from: l.status, to, note, userId: l.user_id, productId: l.product_id } });
      return true;
    });
    // Lost a race with another administrator: report what the licence is now rather than pretending this call did it.
    if (!ok) throw new AppError(409, 'CONFLICT', 'This licence was changed by someone else. Reload and try again.');
  }

  // ------------------------------------------------------------------ validation (called by bots, no session)
  /**
   * Answers "may this key run this product right now?". Unknown keys, malformed keys and keys for another product all get the same
   * answer, so the endpoint cannot be used to discover which keys exist. Only status and the product's own name/expiry are disclosed.
   */
  async validate(rawKey: string, productSlug: string): Promise<ValidationResult> {
    const invalid: ValidationResult = { valid: false, status: 'invalid' };
    const key = repo.normalizeKey(rawKey);
    if (!key) return invalid;
    const l = await repo.getLicenseViewByKey(this.db, key);
    if (!l || l.product_slug !== productSlug) return invalid;
    const at = this.now();
    const status = effectiveStatus(l, at);
    if (status === 'active') {
      await repo.recordValidation(this.db, l.id, at);
      return { valid: true, status, product: l.product_slug, expiresAt: l.expires_at };
    }
    // Refusals of a real key are worth a record, but at most one per hour per licence so a bot retrying in a loop cannot flood the log.
    if (await repo.markRefused(this.db, l.id, at, new Date(at.getTime() - HOUR_MS))) {
      await audit(this.db, { action: 'marketplace.license.validation_refused', entityType: 'marketplace_license', entityId: l.id, data: { status } });
    }
    return { valid: false, status, product: l.product_slug, expiresAt: l.expires_at };
  }
}
