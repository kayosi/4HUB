import { Link } from 'react-router-dom';

export const BRAND_NAME = '4Hub Trading Lab';

/**
 * The owner's 4HUB artwork (`public/logo.png`, its navy backdrop removed) with "Trading Lab" beside it on the same line.
 * The letters in the artwork are white, so `tone="light"` puts the lockup on a navy chip. Screen readers read "4Hub Trading Lab".
 */
export function Logo({ to = '/', tone = 'dark', size = 38, onClick }: { to?: string | null; tone?: 'dark' | 'light'; size?: number; onClick?: () => void }) {
  const height = Math.round(size * 0.66);
  const inner = (
    <>
      <img className="brand-img" src="/logo.png" alt="" width={Math.round((height * 560) / 146)} height={height} />
      <span className="brand-sub"><span className="sr-only">4Hub </span>Trading Lab</span>
    </>
  );
  return to === null
    ? <span className={`brand brand-on-${tone}`}>{inner}</span>
    : <Link to={to} className={`brand brand-on-${tone}`} onClick={onClick} aria-label={`${BRAND_NAME}, home`}>{inner}</Link>;
}
