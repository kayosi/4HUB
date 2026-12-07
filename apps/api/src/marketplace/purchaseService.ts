import type { Db } from '../db/index.js';
import { withTransaction } from '../db/index.js';
import { AppError, conflict } from '../errors.js';
import type { AuthUser } from '../auth/access.js';
import type { BillingService } from '../billing/service.js';
import type { ProductSettlement } from '../billing/settlement.js';
import type { NextAction } from '../billing/providers/types.js';
import { audit, getPaymentByIdempotencyKey, type PaymentRow } from '../billing/repo.js';
import type { ProductRow } from './model.js';
import * as repo from './purchaseRepo.js';
import type { FileRow, PurchaseRow } from './purchaseRepo.js';
import type { MarketplaceLicenses } from './licenseService.js';

type Tx = Pick<Db, 'query'>;
const pgCode = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;
const DAY_MS = 86_400_000;

export interface PurchaseOptions {
  /** A payment still waiting for the provider blocks a second checkout for the same product for this long. */
  pendingWindowMs: number;
  /** Downloads one member may make per product per rolling 24 hours (a legitimate buyer needs a handful). */
  downloadsPerDay: number;
}

const snapshotOf = (p: ProductRow): repo.ProductSnapshot => ({ name: p.name, slug: p.slug, version: p.version, platform: p.platform, kind: p.kind });

/**
 * Reacts to what the payment system decides. Called by BillingService inside the payment's own transaction, so money and access
 * change together or not at all. Every method is safe to repeat: a redelivered webhook finds the work already done.
 */
export class PurchaseSettlement implements ProductSettlement {
  constructor(private readonly licenses: MarketplaceLicenses) {}

  async paid(tx: Tx, payment: PaymentRow, at: Date): Promise<void> {
    const purchase = await repo.getPurchaseByPayment(tx, payment.id);
    if (!purchase || !payment.product_id) {
      // Cannot happen (a payment and its purchase are created together). If it ever does, say so loudly instead of failing the webhook forever.
      await audit(tx, { action: 'marketplace.purchase.missing', entityType: 'payment', entityId: payment.id, data: { productId: payment.product_id } });
      return;
    }
    if (purchase.status === 'completed' && !purchase.revoked_at) return; // already granted
    const alreadyOwned = await repo.findEntitlement(tx, payment.user_id, payment.product_id);
    // A second payment for something the member already holds still completes (they paid), but gives nothing extra and is flagged for a refund.
    const done = await repo.transitionPurchase(tx, purchase.id, {
      from: ['pending', 'failed', 'cancelled'], to: 'completed', completedAt: at,
      entitlementKey: alreadyOwned ? null : repo.entitlementKey(payment.user_id, payment.product_id),
    });
    if (!done) return;
    // The licence is issued in this same transaction, only for the purchase that actually holds the entitlement.
    if (!alreadyOwned) await this.licenses.issueForPurchase(tx, done);
    await audit(tx, {
      action: alreadyOwned ? 'marketplace.purchase.duplicate_payment' : 'marketplace.purchase.completed', entityType: 'marketplace_purchase', entityId: purchase.id,
      data: { paymentId: payment.id, productId: payment.product_id },
    });
  }

  async unpaid(tx: Tx, payment: PaymentRow, to: 'failed' | 'cancelled'): Promise<void> {
    const purchase = await repo.getPurchaseByPayment(tx, payment.id);
    if (!purchase) return;
    const done = await repo.transitionPurchase(tx, purchase.id, { from: ['pending'], to });
    if (done) await audit(tx, { action: `marketplace.purchase.${to}`, entityType: 'marketplace_purchase', entityId: purchase.id, data: { paymentId: payment.id, reason: payment.failure_reason } });
  }

  async refunded(tx: Tx, payment: PaymentRow, full: boolean, at: Date): Promise<void> {
    if (!full) return; // a partial refund keeps the product
    const purchase = await repo.getPurchaseByPayment(tx, payment.id);
    if (!purchase) return;
    const done = await repo.transitionPurchase(tx, purchase.id, { from: ['completed'], to: 'refunded', revokedAt: at, revokeReason: 'refunded' });
    if (done) await this.licenses.revokeForPurchase(tx, purchase.id, 'refunded');
    if (done) await audit(tx, { action: 'marketplace.purchase.revoked', entityType: 'marketplace_purchase', entityId: purchase.id, data: { paymentId: payment.id, reason: 'refunded' } });
  }
}

export interface CheckoutInput { provider?: string | undefined; phoneNumber?: string | undefined; idempotencyKey?: string | undefined }
export type AcquireResult =
  | { kind: 'free'; purchase: PurchaseRow; created: boolean }
  | { kind: 'paid'; purchase: PurchaseRow; payment: PaymentRow; action: NextAction | null; created: boolean };

export class MarketplacePurchases {
  constructor(private readonly db: Db, private readonly billing: BillingService, private readonly opts: PurchaseOptions, private readonly now: () => Date, private readonly licenses: MarketplaceLicenses) {}

  /**
   * Starts a purchase (paid) or records an acquisition (free). Everything that matters (is it for sale, what it costs, whether
   * the member already has it) is read from OUR database here; the request supplies only the product and how to pay.
   */
  async acquire(user: AuthUser, product: ProductRow, input: CheckoutInput): Promise<AcquireResult> {
    if (product.status !== 'published' || product.availability !== 'available')
      throw new AppError(409, 'PRODUCT_NOT_AVAILABLE', 'This product is not available to get right now');
    if (((await repo.countFilesForProducts(this.db, [product.id])).get(product.id) ?? 0) === 0)
      throw new AppError(409, 'PRODUCT_NOT_AVAILABLE', 'This product has no downloadable files yet, so it cannot be acquired');
    const owned = await repo.findEntitlement(this.db, user.id, product.id);
    if (owned) {
      if (product.pricing === 'free') return { kind: 'free', purchase: owned, created: false };
      throw new AppError(409, 'ALREADY_OWNED', 'You already own this product');
    }
    return product.pricing === 'free' ? this.acquireFree(user, product) : this.checkoutPaid(user, product, input);
  }

  private async acquireFree(user: AuthUser, product: ProductRow): Promise<AcquireResult> {
    const at = this.now();
    try {
      const purchase = await withTransaction(this.db, async (tx) => {
        const row = await repo.insertPurchase(tx, {
          userId: user.id, productId: product.id, source: 'free', status: 'completed', paymentId: null, amountMinor: 0, currency: product.currency,
          snapshot: snapshotOf(product), entitlementKey: repo.entitlementKey(user.id, product.id), completedAt: at, now: at,
        });
        await this.licenses.issueForPurchase(tx, row);
        await audit(tx, { actorId: user.id, action: 'marketplace.purchase.free_acquired', entityType: 'marketplace_purchase', entityId: row.id, data: { productId: product.id } });
        return row;
      });
      return { kind: 'free', purchase, created: true };
    } catch (e) {
      // Two simultaneous requests: the unique entitlement key lets one win; the other returns the winner's row.
      const existing = pgCode(e) === '23505' ? await repo.findEntitlement(this.db, user.id, product.id) : undefined;
      if (existing) return { kind: 'free', purchase: existing, created: false };
      throw e;
    }
  }

  private async checkoutPaid(user: AuthUser, product: ProductRow, input: CheckoutInput): Promise<AcquireResult> {
    if (!input.provider) throw new AppError(400, 'BAD_REQUEST', 'Choose a payment method', { provider: 'Choose a payment method' });
    const at = this.now();
    // One payment in flight per product. Replaying the SAME idempotency key (a double click, a retry) is still answered normally.
    const pending = await repo.findPendingSince(this.db, user.id, product.id, new Date(at.getTime() - this.opts.pendingWindowMs));
    if (pending && !(input.idempotencyKey && (await getPaymentByIdempotencyKey(this.db, user.id, input.idempotencyKey))))
      throw new AppError(409, 'PURCHASE_PENDING', 'You already have a payment in progress for this product. Check its status first.', { paymentId: pending.payment_id });
    let purchase!: PurchaseRow;
    const r = await this.billing.beginPayment(user, {
      planId: null, productId: product.id, amountMinor: product.price_minor, currency: product.currency, description: `4HUB ${product.name}`,
      snapshot: { code: `product:${product.slug}`, name: product.name, tier: 'marketplace', durationDays: 0, kind: 'product', productSlug: product.slug },
      attach: async (tx, payment) => {
        purchase = await repo.insertPurchase(tx, {
          userId: user.id, productId: product.id, source: 'payment', status: 'pending', paymentId: payment.id, amountMinor: payment.amount_minor,
          currency: payment.currency, snapshot: snapshotOf(product), entitlementKey: null, completedAt: null, now: at,
        });
      },
    }, { provider: input.provider, ...(input.phoneNumber ? { phoneNumber: input.phoneNumber } : {}), ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}) });
    if (r.created) return { kind: 'paid', purchase, payment: r.payment, action: r.action, created: true };
    const existing = await repo.getPurchaseByPayment(this.db, r.payment.id);
    if (!existing || existing.product_id !== product.id) throw conflict('This idempotency key was already used for a different checkout');
    return { kind: 'paid', purchase: existing, payment: r.payment, action: null, created: false };
  }

  /** What a member may do with a product right now, from the entitlement rule only. */
  async access(userId: string, product: ProductRow): Promise<{ purchase: PurchaseRow | undefined; files: FileRow[]; pendingPaymentId: string | null; downloadsPaused: boolean }> {
    const purchase = await repo.findEntitlement(this.db, userId, product.id);
    const pending = purchase ? undefined : await repo.findPendingSince(this.db, userId, product.id, new Date(this.now().getTime() - this.opts.pendingWindowMs));
    return { purchase, files: purchase ? (await repo.listCurrentFilesForProducts(this.db, [product.id])).get(product.id) ?? [] : [], pendingPaymentId: pending?.payment_id ?? null, downloadsPaused: purchase ? !(await this.licenses.allowsDownload(userId, product.id)) : false };
  }

  /**
   * THE download gate. Returns the purchase that entitles the member, or throws. The caller reads the file only after this succeeds.
   * Not entitled -> 403 PURCHASE_REQUIRED. Over the limit -> 429 DOWNLOAD_LIMIT.
   */
  async authorizeDownload(userId: string, product: ProductRow): Promise<PurchaseRow> {
    const purchase = await repo.findEntitlement(this.db, userId, product.id);
    if (!purchase) throw new AppError(403, 'PURCHASE_REQUIRED', 'Get this product to download it');
    // Owning the product is not enough if its licence has been suspended or revoked: no downloads until that is resolved.
    if (!(await this.licenses.allowsDownload(userId, product.id)))
      throw new AppError(403, 'LICENSE_INACTIVE', 'Your licence for this product is not active, so downloads are paused. Contact support if you think this is a mistake.');
    const used = await repo.countDownloadsSince(this.db, userId, product.id, new Date(this.now().getTime() - DAY_MS));
    if (used >= this.opts.downloadsPerDay)
      throw new AppError(429, 'DOWNLOAD_LIMIT', 'You have reached the daily download limit for this product. Please try again tomorrow.');
    return purchase;
  }

  async recordDownload(userId: string, purchase: PurchaseRow, file: FileRow): Promise<void> {
    await repo.insertDownload(this.db, { userId, productId: purchase.product_id, purchaseId: purchase.id, fileId: file.id, fileName: file.file_name, now: this.now() });
  }
}
