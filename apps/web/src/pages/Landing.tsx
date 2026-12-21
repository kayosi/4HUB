import { lazy, Suspense, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { durationLabel, formatMoney, type Plan } from '../lib/billing';
import { categoryLabel, type RoomSummary } from '../lib/rooms';
import type { Resource } from '../lib/resources';
import { priceLabel, type ProductCard } from '../lib/marketplace';
import type { Signal } from '../lib/signals';
import { SignalCard } from '../components/signals/parts';
import { ButtonLink } from '../components/ui';
import { Icon, type IconName } from '../components/ui/Icon';
import { DEFAULT_INTERVAL, DEFAULT_SYMBOL } from '../lib/tradingview';

// Third-party code is not part of the first download: the chart is a separate chunk and only contacts TradingView once it scrolls into view.
const TradingViewChart = lazy(() => import('../components/markets/TradingViewChart'));

/** Public data for the homepage. A failed or empty request just leaves the section with its descriptive text: the page never shows invented content. */
function usePublic<T>(path: string): T | undefined {
  const s = useAsync(() => api<T>(path));
  return s.status === 'ready' ? s.data : undefined;
}

function Section({ id, eyebrow, title, intro, children, tone }: { id: string; eyebrow: string; title: string; intro: ReactNode; children?: ReactNode; tone?: 'alt' }) {
  return (
    <section id={id} className={`lp-section${tone === 'alt' ? ' lp-alt' : ''}`} aria-labelledby={`${id}-title`}>
      <div className="container">
        <div className="lp-head">
          <p className="eyebrow">{eyebrow}</p>
          <h2 id={`${id}-title`}>{title}</h2>
          <p className="muted lp-intro">{intro}</p>
        </div>
        {children}
      </div>
    </section>
  );
}

/** An illustration of the workspace, not data: no prices, no results, no figures. */
function HeroVisual() {
  const candles: [number, number, number, number][] = [[34, 52, 40, 48], [44, 60, 36, 40], [42, 58, 46, 54], [50, 66, 44, 62], [58, 74, 52, 56], [54, 70, 50, 68], [64, 82, 60, 78], [72, 90, 66, 70], [68, 86, 64, 84]];
  return (
    <figure className="lp-visual" aria-label="Illustration of the 4HUB workspace">
      <div className="lp-window" aria-hidden="true">
        <div className="lp-window-bar"><i /><i /><i /><span>4HUB</span></div>
        <div className="lp-window-tabs"><b>Signals</b><span>Markets</span><span>Community</span><span>Marketplace</span></div>
        <div className="lp-window-body">
          <svg viewBox="0 0 270 110" className="lp-candles" preserveAspectRatio="none" focusable="false">
            {[22, 55, 88].map((y) => <line key={y} x1="0" x2="270" y1={y} y2={y} stroke="var(--border)" strokeWidth="1" />)}
            {candles.map(([lo, hi, o, c], i) => {
              const up = c >= o;
              const x = 18 + i * 28;
              const y = (v: number) => 104 - v;
              return (
                <g key={i} stroke={up ? 'var(--positive)' : 'var(--negative)'} fill={up ? 'var(--positive)' : 'var(--negative)'}>
                  <line x1={x} x2={x} y1={y(hi)} y2={y(lo)} strokeWidth="1.5" />
                  <rect x={x - 6} width="12" y={y(Math.max(o, c))} height={Math.max(3, Math.abs(c - o))} rx="1.5" />
                </g>
              );
            })}
          </svg>
          <div className="lp-mock-signal">
            <div className="lp-mock-top"><span className="dir dir-buy">▲ Buy</span><span className="lp-skel lp-skel-sm" /></div>
            {['Entry', 'Stop loss', 'Take profit'].map((l) => <div key={l} className="lp-mock-row"><span>{l}</span><span className="lp-lock"><Icon name="lock" size={12} /></span></div>)}
          </div>
        </div>
      </div>
      <figcaption className="muted small">Signals, charts, community and marketplace in one workspace.</figcaption>
    </figure>
  );
}

const PILLARS: { id: string; icon: IconName; title: string; text: string }[] = [
  { id: 'signals', icon: 'signals', title: 'Trading signals', text: 'Trade ideas with direction and timeframe for everyone, full details for premium.' },
  { id: 'markets', icon: 'chart', title: 'Market analysis', text: 'Live TradingView charts to study the market yourself.' },
  { id: 'resources', icon: 'book', title: 'Trading resources', text: 'Video lessons, plus a way to ask for training.' },
  { id: 'community', icon: 'chat', title: 'Community', text: 'Rooms to discuss markets and share what you learn.' },
  { id: 'journal', icon: 'list', title: 'Trading journal', text: 'Notes, goals and progress, in one private place.' },
  { id: 'marketplace', icon: 'store', title: 'Marketplace', text: 'Trading bots and Expert Advisors you can download.' },
];

const STEPS = [
  { title: 'Create a free account', text: 'Register with your email. It takes a minute and costs nothing.' },
  { title: 'Explore the platform', text: 'Browse signals, open charts, watch resources and look through the community rooms.' },
  { title: 'Upgrade when you are ready', text: 'Premium unlocks full signal details and premium rooms. Pick a plan and pay with an available method.' },
  { title: 'Add bots and EAs', text: 'Get products from the marketplace, then manage your downloads and licences from your dashboard.' },
];

export default function Landing() {
  const { user } = useAuth();
  const signals = usePublic<{ signals: Signal[] }>('/signals?limit=3')?.signals ?? [];
  const resources = usePublic<{ resources: Resource[] }>('/resources')?.resources ?? [];
  const rooms = usePublic<{ rooms: RoomSummary[] }>('/rooms')?.rooms ?? [];
  const products = usePublic<{ products: ProductCard[] }>('/marketplace/products?limit=3')?.products ?? [];
  const plans = (usePublic<{ plans: Plan[] }>('/billing/plans')?.plans ?? []).filter((p) => p.isActive);

  return (
    <div className="landing">
      <section className="lp-hero" aria-labelledby="hero-title">
        <div className="container lp-hero-grid">
          <div>
            <p className="eyebrow">Signals · Analysis · Community</p>
            <h1 id="hero-title">One platform for the way you trade.</h1>
            <p className="lp-lede">
              4HUB brings trading signals, live market charts, learning resources, a trader community and a marketplace for bots and Expert Advisors together
              in one clear place. Join free and explore; upgrade for premium access.
            </p>
            <div className="hero-actions">
              {user ? <ButtonLink to="/dashboard">Go to your dashboard</ButtonLink> : <ButtonLink to="/register">Create free account</ButtonLink>}
              <a className="btn btn-secondary" href="#platform">Explore the platform</a>
            </div>
            {!user && <p className="muted small" style={{ marginTop: 14 }}>Already a member? <Link to="/login">Sign in</Link></p>}
          </div>
          <HeroVisual />
        </div>
      </section>

      <section id="platform" className="lp-section" aria-label="What you can access">
        <div className="container">
          <ul className="lp-pillars">
            {PILLARS.map((p) => (
              <li key={p.id}>
                <a href={`#${p.id}`} className="lp-pillar">
                  <span className="quick-icon"><Icon name={p.icon} size={22} /></span>
                  <strong>{p.title}</strong>
                  <span className="muted small">{p.text}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <Section id="signals" eyebrow="Trading signals" title="See the idea. Unlock the detail." tone="alt"
        intro="Every signal shows its asset, direction and timeframe. Entry, stop loss, targets, chart and analysis are available to premium members only, and are never sent to visitors.">
        {signals.length > 0 && <div className="feed" aria-label="Latest signals">{signals.map((s) => <SignalCard key={s.id} signal={s} />)}</div>}
        <div className="hero-actions">
          <ButtonLink to="/signals">Browse signals</ButtonLink>
          <ButtonLink to="/performance" variant="secondary">See the track record</ButtonLink>
        </div>
      </Section>

      <Section id="markets" eyebrow="Market analysis" title="Charts you can work with."
        intro="Study the market on TradingView's charting widget: change the symbol, timeframe and tools right in the chart. The chart is provided by TradingView for analysis. 4HUB does not place trades.">
        <Suspense fallback={null}>
          <TradingViewChart symbol={DEFAULT_SYMBOL} interval={DEFAULT_INTERVAL} height="clamp(300px, 46vh, 440px)" deferUntilVisible title="XAUUSD chart" />
        </Suspense>
        <div className="hero-actions"><ButtonLink to="/markets">Open Markets</ButtonLink></div>
      </Section>

      <Section id="resources" eyebrow="Trading resources" title="Learn at your own pace." tone="alt"
        intro="Video lessons collected in one place. If you want more guidance, you can also ask for training with an instructor from the Resources page.">
        {resources.length > 0 && (
          <ul className="lp-list" aria-label="Available resources">
            {resources.slice(0, 4).map((r) => <li key={r.id}><Icon name="play" size={16} /> <span>{r.title}</span></li>)}
          </ul>
        )}
        <div className="hero-actions"><ButtonLink to="/resources">Browse resources</ButtonLink></div>
      </Section>

      <Section id="community" eyebrow="Community" title="Trade alongside other traders."
        intro="Community rooms are organised by topic. Premium rooms are listed for everyone but open only to premium members.">
        {rooms.length > 0 && (
          <ul className="lp-rooms" aria-label="Community rooms">
            {rooms.slice(0, 4).map((r) => (
              <li key={r.id} className="card">
                <strong>{r.name}</strong>
                <span className="muted small">{categoryLabel(r.category)}</span>
                <span className={`badge${r.access === 'premium' ? ' badge-premium' : ''}`}>{r.access === 'premium' ? 'Premium' : 'Public'}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="hero-actions"><ButtonLink to="/rooms">View rooms</ButtonLink></div>
      </Section>

      <Section id="journal" eyebrow="Trading journal" title="A private place to review how you trade."
        intro="Write what you planned and how it went, set goals you can measure, and track your progress. Everything in your journal is visible only to you. Automatic MT5 import is not available yet, so nothing is imported on your behalf.">
        <ul className="lp-list" aria-label="What the journal offers">
          <li><Icon name="check" size={16} /> <span>Journal entries for a trade, a day, a week or a general reflection</span></li>
          <li><Icon name="check" size={16} /> <span>Personal goals with progress updates and your own reflections</span></li>
          <li><Icon name="check" size={16} /> <span>Performance figures calculated from imported trades, when a connection is available</span></li>
        </ul>
        <div className="hero-actions">{user ? <ButtonLink to="/journal" variant="cta">Open your journal</ButtonLink> : <ButtonLink to="/register" variant="cta">Create free account</ButtonLink>}</div>
      </Section>

      <Section id="marketplace" eyebrow="Marketplace" title="Bots and Expert Advisors." tone="alt"
        intro="A catalogue of trading bots and Expert Advisors. Products you add are yours to download, with licences you can manage from your dashboard.">
        {products.length > 0 && (
          <ul className="lp-products" aria-label="Marketplace products">
            {products.map((p) => (
              <li key={p.id} className="card">
                {p.cover && <img src={p.cover.url} alt={p.cover.altText || ''} loading="lazy" />}
                <Link to={`/marketplace/${p.slug}`}><strong>{p.name}</strong></Link>
                <span className="muted small">{p.summary}</span>
                <span className="badge">{priceLabel(p)}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="hero-actions"><ButtonLink to="/marketplace">Browse the marketplace</ButtonLink></div>
      </Section>

      <Section id="membership" eyebrow="Membership" title="Start free. Upgrade for premium."
        intro="A free account lets you explore. Premium plans unlock the full detail of premium signals and premium community rooms.">
        {plans.length > 0 && (
          <ul className="lp-plans" aria-label="Membership plans">
            {plans.map((p) => (
              <li key={p.id} className="card">
                <h3>{p.name}</h3>
                <p className="lp-price">{p.priceMinor === 0 ? 'Free' : formatMoney(p.priceMinor, p.currency)}{p.priceMinor > 0 && <span className="muted small"> / {durationLabel(p.durationDays)}</span>}</p>
                <ul className="checklist">{p.features.slice(0, 4).map((f) => <li key={f}>{f}</li>)}</ul>
              </li>
            ))}
          </ul>
        )}
        <div className="hero-actions"><ButtonLink to="/pricing">Compare plans</ButtonLink></div>
      </Section>

      <Section id="how" eyebrow="How 4HUB works" title="From sign-up to your first signal in four steps." tone="alt" intro="">
        <ol className="lp-steps">
          {STEPS.map((s, i) => (
            <li key={s.title}><span className="lp-step-n" aria-hidden="true">{i + 1}</span><strong>{s.title}</strong><span className="muted">{s.text}</span></li>
          ))}
        </ol>
      </Section>

      <section className="lp-final" aria-labelledby="final-title">
        <div className="container">
          <h2 id="final-title">Ready to look around?</h2>
          <p className="muted">Create a free account to get started. Trading involves risk and nothing on 4HUB is a guarantee of profit.</p>
          <div className="hero-actions lp-center">
            {user ? <ButtonLink to="/dashboard">Go to your dashboard</ButtonLink> : <><ButtonLink to="/register">Create free account</ButtonLink><ButtonLink to="/login" variant="secondary">Sign in</ButtonLink></>}
          </div>
        </div>
      </section>
    </div>
  );
}
