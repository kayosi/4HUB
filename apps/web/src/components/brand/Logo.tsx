import { Link } from 'react-router-dom';

/** The mark from the supplied 4HUB artwork: a "4" and a rising arrow inside a hexagon. Colours come from tokens.css. Decorative. */
export function LogoMark({ size = 38 }: { size?: number }) {
  return (
    <svg className="brand-mark" viewBox="174 204 606 692" width={Math.round((size * 606) / 692)} height={size} aria-hidden="true" focusable="false">
      <polygon points="477,212 772,382 772,718 477,888 183,718 183,382" fill="var(--brand-blue)" stroke="var(--brand-blue)" strokeWidth="16" strokeLinejoin="round"/><polygon points="477,243 744,397 744,703 477,857 212,703 212,397" fill="var(--brand-navy)"/><polygon points="304,635 503,394 503,498 399,635" fill="var(--brand-coral)"/><path d="M503 394H563V635H652V684H563V748H503V684H303V635H503Z" fill="var(--brand-blue)"/><polygon points="572,594 614,553 581,520 642,459 619,424 716,408 704,506 668,477 627,519 654,564 594,618" fill="var(--brand-orange)"/>
    </svg>
  );
}

/** HUB as drawn in the artwork: heavy rounded strokes, with the U in orange. */
function HubWord() {
  return (
    <svg className="brand-word" viewBox="0 0 310 124" aria-hidden="true" focusable="false" fill="none" strokeWidth="24" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 12V112M84 12V112M12 62H84" stroke="currentColor" />
      <path d="M122 12V76C122 124 196 124 196 76V12" stroke="var(--brand-orange)" />
      <path d="M234 12V112H268C306 112 306 60 268 60H234M234 12H264C298 12 298 60 264 60" stroke="currentColor" />
    </svg>
  );
}

export const BRAND_NAME = '4Hub Trading Lab';

/**
 * The lockup from the artwork: the mark, with HUB over "Trading Lab" beside it. For screen readers and copy/paste it reads "4Hub Trading Lab".
 * On dark backgrounds the navy letters of the artwork are drawn in the light text colour; `tone="light"` keeps the original navy.
 */
export function Logo({ to = '/', tone = 'dark', size = 38, onClick }: { to?: string | null; tone?: 'dark' | 'light'; size?: number; onClick?: () => void }) {
  const inner = (
    <>
      <LogoMark size={size} />
      <span className="brand-text" style={{ ['--s' as string]: `${size}px` }}>
        <span className="sr-only">4Hub </span>
        <HubWord />
        <span className="brand-sub">Trading Lab</span>
      </span>
    </>
  );
  return to === null
    ? <span className={`brand brand-on-${tone}`}>{inner}</span>
    : <Link to={to} className={`brand brand-on-${tone}`} onClick={onClick} aria-label={`${BRAND_NAME}, home`}>{inner}</Link>;
}
