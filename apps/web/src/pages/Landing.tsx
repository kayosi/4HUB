import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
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
import { SocialSection } from '../components/social/Social';
import { HeroMedia } from '../components/home/HeroMedia';
import { BRAND_NAME } from '../components/brand/Logo';
import { DEFAULT_INTERVAL, DEFAULT_SYMBOL } from '../lib/tradingview';
import { useMeta } from '../lib/useMeta';
import type { Report } from '../lib/performance';
import type { Course } from '../lib/resources';

// Third-party code is not part of the first download: the chart is a separate chunk and only contacts TradingView once it scrolls into view.
const TradingViewChart = lazy(() => import('../components/markets/TradingViewChart'));

/** Public data for the homepage. A failed or empty request just leaves the section with its descriptive text: the page never shows invented content. */
function usePublic<T>(path: string): T | undefined {
  const s = useAsync(() => api<T>(path));
  return s.status === 'ready' ? s.data : undefined;
}

function Section({ id, eyebrow, title, intro, actions, media, children, tone, flip }: {
  id: string; eyebrow: string; title: string; intro?: ReactNode; actions?: ReactNode; media?: ReactNode; children?: ReactNode; tone?: 'alt'; flip?: boolean;
}) {
  return (
    <section id={id} className={`lp-section${tone === 'alt' ? ' lp-alt' : ''}`} aria-labelledby={`${id}-title`}>
      <div className={`container${media ? ` lp-split${flip ? ' lp-flip' : ''}` : ''}`}>
        <div className="lp-copy">
          <div className="lp-head">
            <p className="eyebrow">{eyebrow}</p>
            <h2 id={`${id}-title`}>{title}</h2>
            {intro && <p className="muted lp-intro">{intro}</p>}
          </div>
          {media && children}
          {media && actions && <div className="hero-actions">{actions}</div>}
        </div>
        {media ? <div className="lp-media">{media}</div> : <>{children}{actions && <div className="hero-actions">{actions}</div>}</>}
      </div>
    </section>
  );
}

const Points = ({ label, items }: { label?: string; items: string[] }) => (
  <ul className="lp-points" aria-label={label}>{items.map((t) => <li key={t}><Icon name="check" size={16} /> <span>{t}</span></li>)}</ul>
);

const Shot = ({ src, alt, caption }: { src: string; alt: string; caption: string }) => (
  <figure className="lp-shot"><img src={src} alt={alt} width={1100} height={720} loading="lazy" decoding="async" /><figcaption className="muted small">{caption}</figcaption></figure>
);

const PILLARS: { id: string; icon: IconName; title: string; text: string }[] = [
  { id: 'signals', icon: 'signals', title: 'Signals', text: 'Structured trade ideas with entry, stop and targets.' },
  { id: 'markets', icon: 'chart', title: 'Markets', text: 'TradingView charts to study the market yourself.' },
  { id: 'track-record', icon: 'trophy', title: 'Track record', text: 'What happened to published signals, losses included.' },
  { id: 'journal', icon: 'list', title: 'Journal', text: 'Plans, lessons and goals, private to you.' },
  { id: 'ai', icon: 'spark', title: '4HUB AI', text: 'Explains signals and charts for learning.' },
  { id: 'resources', icon: 'book', title: 'Learning', text: 'Courses and video lessons in one place.' },
  { id: 'community', icon: 'chat', title: 'Community', text: 'Topic rooms to discuss with other traders.' },
  { id: 'marketplace', icon: 'store', title: 'Marketplace', text: 'Trading bots and Expert Advisors to download.' },
];

const FAQ: [string, ReactNode][] = [
  ['What is 4Hub Trading Lab?', 'A web platform that brings together trading signals, charts, lessons, a private journal, an AI study assistant, community rooms and trading tools.'],
  ['How do signals work?', 'Each one shows the instrument, direction and timeframe. Premium members also see the entry, stop loss, targets, chart and analysis. Updates and the final outcome are recorded on the signal.'],
  ['What is the Golden Bull Strategy?', 'It is the 4HUB trading strategy. Lessons appear under Courses and resources when they are published. 4HUB AI explains its rules only from published 4HUB material.'],
  ['What does membership include?', <>Free accounts can explore the platform and ask 4HUB AI a limited number of questions each day. Premium adds full premium signals, premium rooms, a larger AI allowance, chart analysis and journal review. See <Link to="/pricing">pricing</Link>.</>],
  ['How does 4HUB AI work?', 'You ask a question, pick a signal or upload a chart screenshot and receive an educational explanation. It has no live market data, can be wrong, and does not tell you to buy or sell.'],
  ['Is the journal private?', 'Yes. Only you can see your journal. If you ask 4HUB AI to review it, the notes needed for that answer are sent to our AI provider.'],
  ['Can I cancel?', <>Premium does not renew automatically. You can cancel on your Billing page and keep access until the period you paid for ends. See <Link to="/refunds">refunds and cancellation</Link>.</>],
  ['How are risks explained?', <>Trading can lose you money. Read the <Link to="/risk">risk disclosure</Link> before acting on anything.</>],
  ['How do I get help?', <>Start at <Link to="/contact">contact and support</Link>.</>],
];

/** Real counts from the public track record. Nothing is shown until a signal has been published. */
function RecordSummary({ report }: { report: Report }) {
  const t = report.summary;
  const figures: [string, string | number, string?][] = [
    ['Published signals', t.eligible], ['Completed', t.completed], ['Wins', t.win, 'result-positive'], ['Losses', t.loss, 'result-negative'], ['Breakeven', t.breakeven], ['Open', t.open],
  ];
  return (
    <div className="card">
      <dl className="lp-stats">{figures.map(([k, v, cls]) => <div key={k}><dt>{k}</dt><dd className={cls}>{v}</dd></div>)}</dl>
      <p className="small muted">{t.winRate === null || !t.sufficient ? `A win rate is shown only after ${report.methodology.minScored} scored signals.` : `Win rate ${t.winRate}% across ${t.scored} scored signals.`} Past results do not predict future results.</p>
    </div>
  );
}

const STEPS = [
  { title: 'Create a free account', text: 'Register with your email. It takes a minute and costs nothing.' },
  { title: 'Explore the platform', text: 'Browse signals, open charts, watch resources and look through the community rooms.' },
  { title: 'Upgrade when you are ready', text: 'Premium unlocks full signal details and premium rooms. Pick a plan and pay with an available method.' },
  { title: 'Review and improve', text: 'Record your decisions in the journal and return to them. Add marketplace tools if you need them.' },
];

export default function Landing() {
  const { user } = useAuth();
  const signals = usePublic<{ signals: Signal[] }>('/signals?limit=3')?.signals ?? [];
  const library = usePublic<{ resources: Resource[]; courses?: Course[] }>('/resources');
  const resources = library?.resources ?? [];
  const courses = library?.courses ?? [];
  const report = usePublic<Report>('/performance');
  const rooms = usePublic<{ rooms: RoomSummary[] }>('/rooms')?.rooms ?? [];
  const products = usePublic<{ products: ProductCard[] }>('/marketplace/products?limit=3')?.products ?? [];
  const billing = usePublic<{ plans: Plan[]; providers?: { name: string }[] }>('/billing/plans');
  const active = (billing?.plans ?? []).filter((p) => p.isActive).sort((x, y) => (x.durationDays ?? 0) - (y.durationDays ?? 0));
  // The homepage shows free and up to a month; longer terms live on the pricing page.
  const plans = active.filter((p) => (p.durationDays ?? 0) <= 30);
  const methods = billing?.providers ?? [];
  const { hash } = useLocation();
  useEffect(() => { if (hash) document.getElementById(hash.slice(1))?.scrollIntoView?.(); }, [hash]);
  useMeta(null, 'Trading signals, charts, courses, a private journal, an AI study assistant and community in one workspace. Trading involves risk.');
  const account = (label: string) => (user ? <ButtonLink to="/dashboard">Go to your dashboard</ButtonLink> : <ButtonLink to="/register" variant="cta">{label}</ButtonLink>);

  return (
    <div className="landing">
      {/* The video sits behind the whole landing page; sections are translucent over it. */}
      <div className="page-backdrop"><HeroMedia /></div>
      <section className="lp-hero" aria-labelledby="hero-title">
        <div className="container lp-hero-inner">
          <p className="eyebrow eyebrow-brand">{BRAND_NAME}</p>
          <h1 id="hero-title">Trade with structure. Learn from every trade.</h1>
          <p className="lp-lede">
            Market insight, trading education, performance review and a community built around disciplined trading, in one workspace.
            Join free and explore; upgrade for premium access.
          </p>
          <div className="hero-actions">
            <a className="btn btn-secondary" href="#platform">Explore the Platform</a>
            {user ? <ButtonLink to="/dashboard" variant="cta">Go to your dashboard</ButtonLink> : <>
              <ButtonLink to="/register" variant="cta">Create an Account</ButtonLink>
              <Link className="btn btn-ghost" to="/login">Sign In</Link>
            </>}
          </div>
        </div>
      </section>

      <section id="platform" className="lp-section" aria-labelledby="platform-title">
        <div className="container">
          <div className="lp-head">
            <p className="eyebrow">One workspace</p>
            <h2 id="platform-title">Learn, analyse, then review.</h2>
            <p className="muted lp-intro">Each part feeds the next: study a lesson, read a signal against the chart, then record what you did and what you learned.</p>
          </div>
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

      <Section id="signals" tone="alt" eyebrow="Trading signals" title="See the idea. Understand the risk."
        intro="Everyone sees the asset, direction and timeframe. Premium members also see the levels, chart and analysis, which are never sent to visitors."
        actions={<><ButtonLink to="/signals">Browse signals</ButtonLink><ButtonLink to="/performance" variant="secondary">See the track record</ButtonLink></>}
        media={signals.length > 0
          ? <div className="feed" aria-label="Latest signals">{signals.slice(0, 2).map((s) => <SignalCard key={s.id} signal={s} />)}</div>
          : (
            <div className="card lp-anatomy">
              <p className="muted small">What a signal contains (a layout, not a live signal)</p>
              <dl>{['Instrument', 'Direction', 'Timeframe', 'Entry', 'Stop loss', 'Take profit', 'Analysis and risk level'].map((k) => <div key={k}><dt>{k}</dt><dd aria-label="no value">—</dd></div>)}</dl>
            </div>
          )}>
        <Points items={['Entry, stop loss and up to three targets', 'Updates and the final outcome kept with the signal', 'Ask 4HUB AI to explain any signal you can view']} />
      </Section>

      <Section id="markets" eyebrow="Market analysis" title="Charts you can work with."
        intro="Study the market on TradingView's charting widget: change the symbol, timeframe and tools right in the chart. The chart is provided by TradingView for analysis. 4Hub Trading Lab does not place trades."
        actions={<ButtonLink to="/markets">Open Markets</ButtonLink>}>
        <Suspense fallback={null}>
          <TradingViewChart symbol={DEFAULT_SYMBOL} interval={DEFAULT_INTERVAL} height="clamp(300px, 46vh, 440px)" deferUntilVisible title="XAUUSD chart" />
        </Suspense>
      </Section>

      <Section id="track-record" tone="alt" flip eyebrow="Transparency" title="A track record that shows losses too."
        intro="Outcomes of published signals are recorded as wins, losses or breakeven, with corrections visible in each signal's history. No profit or return totals are claimed."
        actions={<ButtonLink to="/performance" variant="secondary">How results are calculated</ButtonLink>}
        media={report?.summary && report.summary.eligible > 0
          ? <RecordSummary report={report} />
          : <div className="card"><h3>No results to show yet</h3><p className="muted">Figures appear here once signals have been published. Nothing is filled in with examples.</p></div>} />

      <Section id="journal" eyebrow="Trading journal" title="A private place to review how you trade."
        intro="Write what you planned and how it went, set goals you can measure and track your progress. Automatic MT5 import is not available yet, so nothing is imported on your behalf."
        actions={user ? <ButtonLink to="/journal" variant="cta">Open your journal</ButtonLink> : <ButtonLink to="/register" variant="cta">Create an Account</ButtonLink>}
        media={<Shot src="/media/preview-journal.webp" alt="The 4Hub trading journal calendar" caption="The journal calendar, shown for a new account." />}>
        <Points label="What the journal offers" items={['Entries for a trade, a day, a week or a reflection', 'Strategy, emotions, mistakes and lessons in your own words', 'Personal goals with progress updates']} />
      </Section>

      <Section id="ai" tone="alt" flip eyebrow="4HUB AI" title="An assistant for studying, not for tipping."
        intro="Ask about trading concepts, have a signal explained, or upload a chart screenshot. Answers are educational only, can be wrong, and are not financial advice."
        actions={<ButtonLink to="/ai">Explore 4HUB AI</ButtonLink>}
        media={<Shot src="/media/preview-ai.webp" alt="The 4HUB AI page with suggested questions" caption="The 4HUB AI workspace." />}>
        <Points items={['Signal explanations from the published record', 'Chart screenshot analysis (premium)', 'Review of your own journal (premium)']} />
      </Section>

      <Section id="resources" eyebrow="Learning and resources" title="Learn at your own pace."
        intro="Courses and video lessons collected in one place, including Golden Bull Strategy lessons as they are published. You can also ask for training with an instructor."
        actions={<ButtonLink to="/resources">Browse resources</ButtonLink>}>
        {courses.length > 0 && (
          <ul className="lp-rooms" aria-label="Courses">
            {courses.slice(0, 4).map((c) => <li key={c.id} className="card"><strong>{c.title}</strong><span className="muted small">{c.description}</span></li>)}
          </ul>
        )}
        {resources.length > 0 && (
          <ul className="lp-list" aria-label="Available resources">
            {resources.slice(0, 4).map((r) => <li key={r.id}><Icon name="play" size={16} /> <span>{r.title}</span></li>)}
          </ul>
        )}
      </Section>

      <Section id="community" tone="alt" eyebrow="Community" title="Trade alongside other traders."
        intro="Community rooms are organised by topic. Premium rooms are listed for everyone but open only to premium members."
        actions={<ButtonLink to="/rooms">View rooms</ButtonLink>}>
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
      </Section>

      <SocialSection isAdmin={user?.role === 'admin'} />

      <Section id="marketplace" eyebrow="Marketplace" title="Bots and Expert Advisors."
        intro="A catalogue of trading tools. Products you add are yours to download, with licences you manage from your dashboard. Automated tools can lose money."
        actions={<ButtonLink to="/marketplace">Browse the marketplace</ButtonLink>}>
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
      </Section>

      <Section id="membership" tone="alt" eyebrow="Membership" title="Start free. Upgrade for premium."
        intro="Pay for the period you want. Premium does not renew automatically, and longer terms are on the pricing page."
        actions={<ButtonLink to="/pricing">Compare plans</ButtonLink>}>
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
        {methods.length > 0 && <p className="muted small">Pay with {methods.map((m) => m.name).join(' or ')}.</p>}
      </Section>

      <Section id="how" eyebrow="How 4Hub Trading Lab works" title="From sign-up to your first review in four steps.">
        <ol className="lp-steps">
          {STEPS.map((s, i) => (
            <li key={s.title}><span className="lp-step-n" aria-hidden="true">{i + 1}</span><strong>{s.title}</strong><span className="muted">{s.text}</span></li>
          ))}
        </ol>
      </Section>

      <Section id="faq" tone="alt" eyebrow="Questions and answers" title="Before you join.">
        <div className="lp-faq">{FAQ.map(([q, answer]) => <details key={q}><summary>{q}</summary><p className="muted">{answer}</p></details>)}</div>
      </Section>

      <section className="lp-final" aria-labelledby="final-title">
        <div className="container">
          <h2 id="final-title">Ready to look around?</h2>
          <p className="muted">Create a free account to get started. Trading involves risk and nothing on 4Hub Trading Lab is a guarantee of profit.</p>
          <div className="hero-actions lp-center">
            {account('Create an Account')}{!user && <ButtonLink to="/login" variant="secondary">Sign in</ButtonLink>}
          </div>
        </div>
      </section>
    </div>
  );
}
