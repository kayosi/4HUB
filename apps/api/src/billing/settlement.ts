import type { Db } from '../db/index.js';
import type { PaymentRow } from './repo.js';

/**
 * What must happen to a purchased PRODUCT when its payment changes state. BillingService owns the money (verification,
 * idempotent webhooks, refunds) and calls this for payments that have a product_id; the marketplace implements it.
 * All three run inside the payment's own database transaction, so access and money can never disagree.
 */
export interface ProductSettlement {
  /** The payment was verified and recorded as succeeded. Grants the purchase (once). */
  paid(tx: Pick<Db, 'query'>, payment: PaymentRow, at: Date): Promise<void>;
  /** A pending payment failed or was cancelled. No access is granted. */
  unpaid(tx: Pick<Db, 'query'>, payment: PaymentRow, to: 'failed' | 'cancelled', at: Date): Promise<void>;
  /** A refund was recorded. A full refund removes the access the payment bought. */
  refunded(tx: Pick<Db, 'query'>, payment: PaymentRow, full: boolean, at: Date): Promise<void>;
}

/** What BillingService needs to know to start a payment, whatever is being bought. */
export interface PayableItem {
  /** Exactly one of planId / productId. */
  planId: string | null;
  productId: string | null;
  /** Frozen copy of what is being bought; also the idempotency identity (replaying a key for another item conflicts). */
  snapshot: PaymentSnapshot;
  amountMinor: number;
  currency: string;
  /** Shown by the provider (e.g. on the M-Pesa prompt). */
  description: string;
  /** Runs in the same transaction as the payment insert, so a payment and what it buys are created together or not at all. */
  attach?: (tx: Pick<Db, 'query'>, payment: PaymentRow) => Promise<void>;
}
export type PaymentSnapshot = PaymentRow['plan_snapshot'];
