import { Link } from 'react-router-dom';

/** The mark: three rising candlesticks on a rounded square. Decorative (the wordmark beside it carries the name). */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill="var(--brand-mark-bg, var(--accent))" />
      <g fill="var(--brand-mark-fg, var(--bg))" stroke="var(--brand-mark-fg, var(--bg))" strokeLinecap="round">
        <path d="M9 9v14M16 6v16M23 10v13" strokeWidth="1.6" fill="none" />
        <rect x="6.6" y="14" width="4.8" height="7" rx="1" strokeWidth="0" />
        <rect x="13.6" y="9.5" width="4.8" height="9" rx="1" strokeWidth="0" />
        <rect x="20.6" y="12" width="4.8" height="8" rx="1" strokeWidth="0" />
      </g>
      <path d="M6 24.5l7-5 4 2.5 9-9" fill="none" stroke="var(--accent-2)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export const BRAND_NAME = '4Hub Trading Lab';

/**
 * Mark + the wordmark "4Hub Trading Lab". `tone="light"` is for light backgrounds (dark ink). The same component is used in the public header,
 * the dashboard, the sign-in and register pages and the footer, so there is one logo.
 */
export function Logo({ to = '/', tone = 'dark', size = 28, onClick }: { to?: string | null; tone?: 'dark' | 'light'; size?: number; onClick?: () => void }) {
  const inner = (
    <>
      <LogoMark size={size} />
      <span className="brand-word"><span className="brand-strong">4Hub</span> <span className="brand-sub">Trading Lab</span></span>
    </>
  );
  return to === null
    ? <span className={`brand brand-on-${tone}`}>{inner}</span>
    : <Link to={to} className={`brand brand-on-${tone}`} onClick={onClick} aria-label={`${BRAND_NAME}, home`}>{inner}</Link>;
}
