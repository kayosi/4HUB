import type { Db } from '../db/index.js';
import { withTransaction } from '../db/index.js';
import { AppError, conflict, notFound } from '../errors.js';
import { audit } from '../billing/repo.js';
import type { ProductRow } from './model.js';
import { findEntitlement } from './purchaseRepo.js';
import * as repo from './reviewRepo.js';
import type { ReviewRow } from './reviewRepo.js';

const pgCode = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;
export interface ReviewInput { rating: number; title: string; body: string }
export type ModerationAction = 'hide' | 'remove' | 'restore';
const MOD: Record<ModerationAction, { from: repo.ReviewStatus[]; to: repo.ReviewStatus }> = {
  hide: { from: ['published'], to: 'hidden' },
  remove: { from: ['published', 'hidden'], to: 'removed' },
  restore: { from: ['hidden', 'removed'], to: 'published' },
};

/**
 * Who may review, and what happens to reviews. A review needs a verified purchase: a completed, un-revoked purchase (paid, or a free
 * acquisition) found by the server, never taken from the request. One review per member per product.
 */
export class MarketplaceReviews {
  constructor(private readonly db: Db, private readonly now: () => Date) {}

  async create(userId: string, product: ProductRow, input: ReviewInput): Promise<ReviewRow> {
    const owned = await findEntitlement(this.db, userId, product.id);
    if (!owned) throw new AppError(403, 'PURCHASE_REQUIRED', 'Only people who own this product can review it');
    if (await repo.getOwnReview(this.db, userId, product.id)) throw new AppError(409, 'REVIEW_EXISTS', 'You have already reviewed this product. You can edit your review instead.');
    try {
      const row = await repo.insertReview(this.db, { productId: product.id, userId, purchaseId: owned.id, ...input, now: this.now() });
      await audit(this.db, { actorId: userId, action: 'marketplace.review.created', entityType: 'marketplace_review', entityId: row.id, data: { productId: product.id, rating: input.rating } });
      return row;
    } catch (e) {
      if (pgCode(e) === '23505') throw new AppError(409, 'REVIEW_EXISTS', 'You have already reviewed this product. You can edit your review instead.');
      throw e;
    }
  }

  /** Authors can edit while their review is published and they still own the product. A moderated review is locked: editing is not a way around moderation. */
  async edit(userId: string, product: ProductRow, input: ReviewInput): Promise<ReviewRow> {
    const mine = await repo.getOwnReview(this.db, userId, product.id);
    if (!mine) throw new AppError(404, 'REVIEW_NOT_FOUND', 'You have not reviewed this product yet');
    if (mine.status !== 'published') throw new AppError(409, 'REVIEW_LOCKED', 'This review has been taken down by our moderators and can no longer be edited.');
    const owned = await findEntitlement(this.db, userId, product.id);
    if (!owned) throw new AppError(403, 'PURCHASE_REQUIRED', 'Only people who own this product can edit their review');
    const row = await repo.updateReview(this.db, mine.id, { ...input, purchaseId: owned.id, now: this.now() }); // relinks to the purchase that makes them eligible today
    await audit(this.db, { actorId: userId, action: 'marketplace.review.edited', entityType: 'marketplace_review', entityId: mine.id, data: { productId: product.id, rating: input.rating, previousRating: mine.rating } });
    return row!;
  }

  /** Staff only (the route enforces it). Repeating an action is harmless; impossible transitions are a 409. */
  async moderate(actorId: string, reviewId: string, action: ModerationAction, note: string): Promise<ReviewRow> {
    const r = await repo.getReview(this.db, reviewId);
    if (!r) throw notFound('Review not found');
    const rule = MOD[action];
    if (r.status === rule.to) return r;
    if (!rule.from.includes(r.status)) throw conflict(`A ${r.status} review cannot be ${action === 'hide' ? 'hidden' : action === 'remove' ? 'removed' : 'restored'}`);
    const at = this.now();
    return withTransaction(this.db, async (tx) => {
      const row = await repo.transitionReview(tx, r.id, { ...rule, by: actorId, note, at });
      if (!row) throw conflict('This review was changed by someone else. Reload and try again.');
      await audit(tx, { actorId, action: `marketplace.review.${rule.to === 'published' ? 'restored' : rule.to}`, entityType: 'marketplace_review', entityId: r.id, data: { productId: r.product_id, from: r.status, note } });
      return row;
    });
  }
}
