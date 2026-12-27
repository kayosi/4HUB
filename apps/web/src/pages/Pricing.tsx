import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useMeta } from '../lib/useMeta';
import { useAsync } from '../lib/useAsync';
import { bestValuePlan, cheaperPerDayPercent, durationLabel, formatMoney, isShortTerm, perDayMinor, saveVsMonthly, type Plan, type ProviderInfo } from '../lib/billing';
import { useAuth } from '../auth/AuthContext';
import { ButtonLink, Card, Spinner } from '../components/ui';
import { ErrorState } from '../components/ui/states';

export default function Pricing() {
  useMeta('Pricing', 'Free and premium membership for 4Hub Trading Lab: what each includes, plan lengths and prices.');
  const { user } = useAuth();
  const s = useAsync(() => api<{ plans: Plan[]; providers: ProviderInfo[] }>('/billing/plans'));
  return (
    <div className="container page">
      <div className="page-head">
        <h1>Pricing</h1>
        <p className="muted">Start free. Upgrade for premium signals, charts and full analysis. Choose the length that suits how you trade.</p>
      </div>
      {s.status === 'loading' && <Spinner label="Loading plans" />}
      {s.status === 'error' && <ErrorState message={s.error.message} onRetry={s.reload} />}
      {s.status === 'ready' && <PlanList plans={s.data.plans} providers={s.data.providers} signedIn={!!user} />}
      <p className="muted small">Premium does not renew automatically. If you cancel, access continues to the end of the period you paid for. See <Link to="/refunds">refunds and cancellation</Link>.</p>
    </div>
  );
}

function PlanList({ plans, providers, signedIn }: { plans: Plan[]; providers: ProviderInfo[]; signedIn: boolean }) {
  const short = plans.filter(isShortTerm).sort((a, b) => a.durationDays! - b.durationDays!);
  const others = plans.filter((p) => p.tier === 'premium' && p.isActive && !isShortTerm(p)).sort((a, b) => a.sortOrder - b.sortOrder);
  const free = plans.find((p) => p.tier === 'free');
  const best = bestValuePlan(plans);
  const currency = plans.find((p) => p.priceMinor > 0)?.currency ?? 'KES';
  return (
    <>
      {short.length > 0 && (
        <ul className="plan-grid" aria-label="Premium plans">
          {short.map((p) => <li key={p.id}><PlanCard plan={p} best={best?.id === p.id} compare={best?.id === p.id ? short.filter((x) => x.durationDays! < p.durationDays!) : []} /></li>)}
        </ul>
      )}
      {best && (
        <p className="muted small plan-fair">
          “Best value” is worked out from the prices above: {best.name} costs {formatMoney(Math.round(perDayMinor(best)!), best.currency)} per day, which is the lowest of these plans.
          Every plan gives the same access; they differ only in length and price.
        </p>
      )}
      {others.length > 0 && (
        <section aria-labelledby="longer-title" className="stack" style={{ marginTop: 'var(--space-6)' }}>
          <h2 id="longer-title" style={{ fontSize: '1.2rem' }}>Longer terms</h2>
          <ul className="plan-grid">{others.map((p) => <li key={p.id}><PlanCard plan={p} best={false} compare={[]} saving={saveVsMonthly(p, short.find((x) => x.durationDays === 30))} /></li>)}</ul>
        </section>
      )}
      {free && <FreeCard plan={free} />}
      {providers.length > 0 && <p className="muted small">Pay with {providers.map((x) => x.name).join(' or ')}. Prices are shown in {currency}.</p>}
      {!signedIn && <p className="muted small">Already a member? <a href="/login">Sign in</a> to manage your plan.</p>}
    </>
  );
}

function FreeCard({ plan }: { plan: Plan }) {
  const { user } = useAuth();
  return (
    <section aria-labelledby="free-title" className="free-plan" style={{ marginTop: 'var(--space-6)' }}>
      <Card>
        <div className="plan">
          <div className="plan-head"><h2 id="free-title" style={{ margin: 0, fontSize: '1.2rem' }}>{plan.name}</h2></div>
          <div className="price" data-testid={`price-${plan.code}`}>Free</div>
          <p className="muted small plan-unit">forever</p>
          {plan.description && <p className="muted">{plan.description}</p>}
          <ul className="checklist">{plan.features.map((f) => <li key={f}>{f}</li>)}</ul>
          {user ? <p className="muted small">{user.access.premium ? 'Included with every account' : 'Your current plan'}</p> : <ButtonLink to="/register" variant="secondary" block>Create free account</ButtonLink>}
        </div>
      </Card>
    </section>
  );
}

function PlanCard({ plan, best, compare, saving = 0 }: { plan: Plan; best: boolean; compare: Plan[]; saving?: number }) {
  const { user } = useAuth();
  const unit = durationLabel(plan.durationDays);
  const day = perDayMinor(plan);
  return (
    <Card>
      <div className={`plan${best ? ' plan-featured' : ''}`} data-best={best || undefined}>
        <div className="plan-head">
          <h2 style={{ margin: 0, fontSize: '1.2rem' }}>{plan.name}</h2>
          {best && <span className="badge badge-best">Best value</span>}
          {saving > 0 && <span className="badge badge-premium" title="Compared with paying for the Monthly plan">Save {saving}%</span>}
        </div>
        <div className="price" data-testid={`price-${plan.code}`}>{formatMoney(plan.priceMinor, plan.currency)}</div>
        <p className="muted small plan-unit">
          per {unit}
          {day !== null && plan.durationDays !== 1 && <> · about {formatMoney(Math.round(day), plan.currency)} per day</>}
        </p>
        {best && compare.length > 0 && (
          <p className="plan-compare">
            {compare.map((c) => `${cheaperPerDayPercent(plan, c)}% cheaper per day than ${c.name.replace('Premium ', '')}`).join(' · ')}
          </p>
        )}
        {plan.description && <p className="muted">{plan.description}</p>}
        <ul className="checklist">{plan.features.map((f) => <li key={f}>{f}</li>)}</ul>
        <ButtonLink to={`/checkout/${plan.code}`} block variant={best ? 'cta' : 'secondary'}>{user?.access.premium ? 'Extend with this plan' : `Choose ${plan.name.replace('Premium ', '')}`}</ButtonLink>
      </div>
    </Card>
  );
}
