import { Link } from 'react-router-dom';

/**
 * The 4HUB logo, from the supplied artwork: a coral "4" whose diagonal is a rising chart line (periwinkle arrow), then HUB in sky blue.
 * Improvements on the original: a thin gap around the arrow where it crosses the "4" (so it stays readable small), slightly softened corners, and a simpler
 * bolder arrow below ~26px. Colours come from CSS variables so the same logo works on dark and light backgrounds. Decorative: the lockup carries the name.
 */
export function LogoMark({ size = 38 }: { size?: number }) {
  const small = size <= 26;
  const line = small ? '117,640 232,520 345,383' : '117,607 192,531 226,561 274,455 345,383';
  const head = '306,348 402,328 382,424 356,397 330,372';
  const arrow = small ? 52 : 36;
  const gap = arrow + (small ? 30 : 14);
  return (
    <svg className="brand-mark" viewBox="88 318 460 440" width={Math.round((size * 460) / 440)} height={size} aria-hidden="true" focusable="false">
      <rect x="96" y="572" width="440" height="68" rx="6" fill="var(--logo-coral, #f0737b)" />
      <rect x="357" y="366" width="83" height="384" rx="6" fill="var(--logo-coral, #f0737b)" />
      <polyline points={line} fill="none" stroke="var(--logo-halo, #0a0f23)" strokeWidth={gap} strokeLinejoin="miter" />
      <polygon points={head} fill="var(--logo-halo, #0a0f23)" stroke="var(--logo-halo, #0a0f23)" strokeWidth="14" strokeLinejoin="miter" />
      <polyline points={line} fill="none" stroke="var(--logo-arrow, #aac5f4)" strokeWidth={arrow} strokeLinejoin="miter" strokeMiterlimit="4" />
      <polygon points={head} fill="var(--logo-arrow, #aac5f4)" stroke="var(--logo-arrow, #aac5f4)" strokeWidth="2" strokeLinejoin="miter" />
    </svg>
  );
}

export const BRAND_NAME = '4Hub Trading Lab';

/**
 * The lockup. THE LOGO is the "4" mark with HUB beside it; "Trading Lab" is a separate line of text underneath, not part of the logo.
 * For screen readers and copy/paste the name reads "4Hub Trading Lab" (the "4" is the picture). `tone="light"` is for light backgrounds.
 */
export function Logo({ to = '/', tone = 'dark', size = 38, onClick }: { to?: string | null; tone?: 'dark' | 'light'; size?: number; onClick?: () => void }) {
  const inner = (
    <>
      <span className="brand-logo" style={{ ['--s' as string]: `${size}px` }}>
        <LogoMark size={size} />
        <span className="brand-hub"><span className="sr-only">4</span>Hub</span>
      </span>{' '}
      <span className="brand-sub">Trading Lab</span>
    </>
  );
  return to === null
    ? <span className={`brand brand-on-${tone}`}>{inner}</span>
    : <Link to={to} className={`brand brand-on-${tone}`} onClick={onClick} aria-label={`${BRAND_NAME}, home`}>{inner}</Link>;
}
