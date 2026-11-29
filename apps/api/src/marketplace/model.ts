export const PLATFORMS = ['mt4', 'mt5', 'ctrader'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const KINDS = ['expert_advisor', 'trading_bot'] as const;
export type Kind = (typeof KINDS)[number];

export const CATEGORIES = ['scalping', 'trend_following', 'grid', 'news_trading', 'hedging', 'multi_strategy', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];

export const PRICINGS = ['free', 'paid'] as const;
export type Pricing = (typeof PRICINGS)[number];

export const AVAILABILITIES = ['available', 'coming_soon', 'unavailable'] as const;
export type Availability = (typeof AVAILABILITIES)[number];

export const STATUSES = ['draft', 'published', 'archived'] as const;
export type Status = (typeof STATUSES)[number];

export const SORTS = ['newest', 'price_asc', 'price_desc', 'name'] as const;
export type Sort = (typeof SORTS)[number];

export const MAX_IMAGES_PER_PRODUCT = 8;

export interface ProductRow {
  id: string;
  slug: string;
  name: string;
  summary: string;
  description: string;
  platform: Platform;
  kind: Kind;
  category: Category;
  version: string;
  publisher: string;
  pricing: Pricing;
  price_minor: number;
  currency: string;
  availability: Availability;
  status: Status;
  created_by: string;
  updated_by: string | null;
  created_at: Date;
  updated_at: Date;
  published_at: Date | null;
  archived_at: Date | null;
}

export interface ImageRow {
  id: string;
  product_id: string;
  storage_key: string;
  content_type: string;
  size_bytes: number;
  alt_text: string;
  position: number;
  created_at: Date;
}
