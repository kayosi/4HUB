import type { OwnReviewRow, PublicReviewRow, RatingSummary, StaffReviewRow } from './reviewRepo.js';

export const serializeSummary = (s: RatingSummary) => ({ count: s.count, average: s.average, distribution: s.distribution });

/** What anyone sees: the review and a display name. No user id, no email, no purchase or moderation details. */
export const serializePublicReview = (r: PublicReviewRow) => ({
  id: r.id, rating: r.rating, title: r.title, body: r.body, authorName: r.author_name, createdAt: r.created_at, editedAt: r.edited_at, verifiedPurchase: true,
});
/** The author's own review, including whether it is currently shown. Staff notes are never included. */
export const serializeOwnReview = (r: OwnReviewRow) => ({
  id: r.id, rating: r.rating, title: r.title, body: r.body, status: r.status, createdAt: r.created_at, editedAt: r.edited_at,
  /** Shown publicly and included in the average. False when moderated, or when the purchase behind it was refunded. */
  counted: r.status === 'published' && r.purchase_valid,
});
export const serializeStaffReview = (r: StaffReviewRow) => ({
  id: r.id, rating: r.rating, title: r.title, body: r.body, status: r.status, authorName: r.author_name, createdAt: r.created_at, editedAt: r.edited_at,
  moderatedAt: r.moderated_at, note: r.moderation_note, purchaseValid: r.purchase_valid, product: { slug: r.product_slug, name: r.product_name },
});
