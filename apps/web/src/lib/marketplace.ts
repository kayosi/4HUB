import { formatMoney } from './billing';

export type Platform = 'mt4' | 'mt5' | 'ctrader';
export type Kind = 'expert_advisor' | 'trading_bot';
export type Category = 'scalping' | 'trend_following' | 'grid' | 'news_trading' | 'hedging' | 'multi_strategy' | 'other';
export type Pricing = 'free' | 'paid';
export type Availability = 'available' | 'coming_soon' | 'unavailable';
export type ProductStatus = 'draft' | 'published' | 'archived';
export type Sort = 'newest' | 'price_asc' | 'price_desc' | 'name';

interface Option<T extends string> { id: T; label: string }
export const PLATFORMS: Option<Platform>[] = [{ id: 'mt4', label: 'MetaTrader 4' }, { id: 'mt5', label: 'MetaTrader 5' }, { id: 'ctrader', label: 'cTrader' }];
export const KINDS: Option<Kind>[] = [{ id: 'expert_advisor', label: 'Expert Advisor' }, { id: 'trading_bot', label: 'Trading bot' }];
export const CATEGORIES: Option<Category>[] = [
  { id: 'scalping', label: 'Scalping' }, { id: 'trend_following', label: 'Trend following' }, { id: 'grid', label: 'Grid' },
  { id: 'news_trading', label: 'News trading' }, { id: 'hedging', label: 'Hedging' }, { id: 'multi_strategy', label: 'Multi-strategy' }, { id: 'other', label: 'Other' },
];
export const PRICINGS: Option<Pricing>[] = [{ id: 'free', label: 'Free' }, { id: 'paid', label: 'Paid' }];
export const AVAILABILITIES: Option<Availability>[] = [{ id: 'available', label: 'Available' }, { id: 'coming_soon', label: 'Coming soon' }, { id: 'unavailable', label: 'Unavailable' }];
export const SORTS: Option<Sort>[] = [{ id: 'newest', label: 'Newest' }, { id: 'price_asc', label: 'Price: low to high' }, { id: 'price_desc', label: 'Price: high to low' }, { id: 'name', label: 'Name A to Z' }];
export const STATUSES: Option<ProductStatus>[] = [{ id: 'draft', label: 'Draft' }, { id: 'published', label: 'Published' }, { id: 'archived', label: 'Archived' }];

export const labelOf = <T extends string>(options: Option<T>[], id: string): string => options.find((o) => o.id === id)?.label ?? id;

export interface ProductImage { id: string; url: string; altText: string; position: number }

export interface ProductCard {
  id: string; slug: string; name: string; summary: string; platform: Platform; kind: Kind; category: Category; version: string; publisher: string;
  pricing: Pricing; isFree: boolean; priceMinor: number; currency: string; availability: Availability; status: ProductStatus; publishedAt: string | null;
  cover: ProductImage | null;
}
export interface ProductDetail extends Omit<ProductCard, 'cover'> {
  description: string; images: ProductImage[]; updatedAt: string;
  /** Open for sale or free acquisition right now (published, available, and with a file to deliver). */
  purchasable: boolean;
}
export interface AdminProduct extends ProductDetail { createdAt: string; archivedAt: string | null }

export interface ProductPage<T = ProductCard> { products: T[]; total: number; limit: number; offset: number; hasMore: boolean; currency: string }

export const priceLabel = (p: Pick<ProductCard, 'isFree' | 'priceMinor' | 'currency'>) => (p.isFree ? 'Free' : formatMoney(p.priceMinor, p.currency));

export const availabilityNote = (a: Availability): string =>
  a === 'available' ? 'The publisher lists this product as ready.'
    : a === 'coming_soon' ? 'Announced by the publisher, but not ready yet.'
      : 'Temporarily withdrawn by the publisher.';

/** Prices are typed in major units ("4999.50") and stored as integer minor units. Returns null for anything that is not a valid amount. */
export function toMinor(input: string): number | null {
  const v = input.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  return Math.round(Number(v) * 100);
}
export const fromMinor = (minor: number): string => (minor / 100).toFixed(2);

/** What the server accepts, mirrored on screen so a bad file is caught before it is sent (the server still decides). */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_IMAGE_MB = 5;
export const MAX_IMAGES = 8;
export const MAX_FILES_PER_UPLOAD = 5;
