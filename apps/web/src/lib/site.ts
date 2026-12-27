/**
 * Public company details. Nothing here is invented: each value is shown only when the owner sets it at build time
 * (Render environment variables), so there are never placeholder addresses or dead social links.
 */
const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const https = (v: unknown) => { const u = clean(v); return u?.startsWith('https://') ? u : undefined; };

export const supportEmail = () => clean(import.meta.env.VITE_SUPPORT_EMAIL);
export const socialLinks = () => ([
  ['X', https(import.meta.env.VITE_SOCIAL_X)],
  ['YouTube', https(import.meta.env.VITE_SOCIAL_YOUTUBE)],
  ['Instagram', https(import.meta.env.VITE_SOCIAL_INSTAGRAM)],
  ['Telegram', https(import.meta.env.VITE_SOCIAL_TELEGRAM)],
  ['WhatsApp', https(import.meta.env.VITE_SOCIAL_WHATSAPP)],
] as const).filter((x): x is readonly [typeof x[0], string] => !!x[1]);

export const RISK_STATEMENT = 'Trading financial markets involves substantial risk and may not be suitable for every person. You can lose money. Past performance does not guarantee future results. 4Hub Trading Lab provides education and trading-related information, not financial advice; you are responsible for your own trading decisions.';
