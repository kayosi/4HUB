import { ApiError } from './api';

export type ReviewStatus = 'published' | 'hidden' | 'removed';
export type ReviewSort = 'newest' | 'oldest' | 'highest' | 'lowest';
export const REVIEW_SORT_LABEL: Record<ReviewSort, string> = { newest: 'Newest first', oldest: 'Oldest first', highest: 'Highest rated', lowest: 'Lowest rated' };
export interface Review { id: string; rating: number; title: string; body: string; authorName: string; createdAt: string; editedAt: string | null; verifiedPurchase: boolean }
export interface OwnReview { id: string; rating: number; title: string; body: string; status: ReviewStatus; createdAt: string; editedAt: string | null; counted: boolean }
export interface RatingSummary { count: number; average: number | null; distribution: Record<'1' | '2' | '3' | '4' | '5', number> }
export interface Viewer { entitled: boolean; canReview: boolean; canEdit: boolean; review: OwnReview | null }
export interface ReviewPage { summary: RatingSummary; reviews: Review[]; total: number; limit: number; offset: number; hasMore: boolean; sort: ReviewSort; viewer: Viewer | null }
export interface StaffReview {
  id: string; rating: number; title: string; body: string; status: ReviewStatus; authorName: string; createdAt: string; editedAt: string | null;
  moderatedAt: string | null; note: string | null; purchaseValid: boolean; product: { slug: string; name: string };
}
export interface StaffReviewPage { reviews: StaffReview[]; total: number; limit: number; offset: number; hasMore: boolean }

export const BODY_MIN = 10;
export const BODY_MAX = 2000;
export const TITLE_MAX = 100;
export const starText = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);

export function reviewMessage(e: unknown): string {
  if (!(e instanceof ApiError)) return 'Something went wrong. Please try again.';
  switch (e.code) {
    case 'PURCHASE_REQUIRED': return 'Only people who own this product can review it.';
    case 'REVIEW_EXISTS': return 'You have already reviewed this product. You can edit your review instead.';
    case 'REVIEW_LOCKED': return 'This review has been taken down by our moderators and can no longer be edited.';
    case 'RATE_LIMITED': return 'Too many requests. Wait a minute and try again.';
    default: return e.message;
  }
}
