/**
 * Public company details. Nothing here is invented: each value is shown only when the owner sets it at build time
 * (Render environment variables), so there are never placeholder addresses or dead social links.
 */
const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
export const supportEmail = () => clean(import.meta.env.VITE_SUPPORT_EMAIL);

export const RISK_STATEMENT = 'Trading financial markets involves substantial risk and may not be suitable for every person. You can lose money. Past performance does not guarantee future results. 4Hub Trading Lab provides education and trading-related information, not financial advice; you are responsible for your own trading decisions.';
