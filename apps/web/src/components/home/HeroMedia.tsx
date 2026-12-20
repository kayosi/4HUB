import { useEffect, useState } from 'react';

export const HERO_VIDEO = '/media/hero-1080.mp4';
export const HERO_POSTER = '/media/hero-poster.jpg';

const reducedMotion = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const saveData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

/** Quiet chart-style backdrop, drawn in SVG: the fallback whenever the video cannot or should not play. No data, no numbers. */
function StaticBackdrop() {
  const pts = '0,330 90,300 170,318 260,250 350,270 440,200 540,222 630,150 720,170 820,96 920,118 1010,60 1100,80 1200,30';
  return (
    <svg className="hero-static" viewBox="0 0 1200 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      {[80, 160, 240, 320].map((y) => <line key={y} x1="0" x2="1200" y1={y} y2={y} stroke="var(--border)" strokeWidth="1" opacity="0.5" />)}
      {Array.from({ length: 13 }, (_, i) => <line key={i} y1="0" y2="400" x1={i * 100} x2={i * 100} stroke="var(--border)" strokeWidth="1" opacity="0.25" />)}
      <polyline points={pts} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" opacity="0.55" />
      <polyline points={pts} fill="none" stroke="var(--accent)" strokeWidth="10" strokeLinejoin="round" opacity="0.06" />
    </svg>
  );
}

/**
 * Full-bleed hero background. The still backdrop is always there; the video plays on top of it only when it exists, the visitor has not asked for
 * reduced motion or data saving, and the browser allows autoplay. The file is checked with a cheap HEAD request first, so a missing file costs no download.
 */
export function HeroMedia() {
  const [motion, setMotion] = useState(() => !reducedMotion() && !saveData());
  const [available, setAvailable] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setMotion(!mq.matches && !saveData());
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);

  useEffect(() => {
    if (!motion) return;
    let live = true;
    fetch(HERO_VIDEO, { method: 'HEAD' })
      .then((r) => { if (live && r.ok && (r.headers.get('content-type') ?? '').startsWith('video/')) setAvailable(true); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [motion]);

  const playing = motion && available && !failed;
  return (
    <div className="hero-media" aria-hidden="true">
      <StaticBackdrop />
      {playing && (
        <video className="hero-video" autoPlay muted loop playsInline preload="metadata" poster={HERO_POSTER} tabIndex={-1}
          disablePictureInPicture disableRemotePlayback onError={() => setFailed(true)}>
          <source src={HERO_VIDEO} type="video/mp4" />
        </video>
      )}
      <div className="hero-overlay" />
    </div>
  );
}
