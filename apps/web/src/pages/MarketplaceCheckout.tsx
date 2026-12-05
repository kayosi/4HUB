import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { formatMoney, type NextAction, type Payment, type Plan, type ProviderInfo } from '../lib/billing';
import { labelOf, PLATFORMS, type ProductDetail } from '../lib/marketplace';
import { accessMessage, type ProductAccess } from '../lib/purchases';
import { Alert, Button, Card, Field, Spinner } from '../components/ui';
import { ErrorState, NotFoundState } from '../components/ui/states';

/** Pay for a marketplace product. Reuses the subscription checkout's payment methods; the server sets the price and confirms the payment. */
export default function MarketplaceCheckout() {
  const { slug = '' } = useParams();
  const nav = useNavigate();
  const s = useAsync(async () => {
    const [product, methods, access] = await Promise.all([
      api<{ product: ProductDetail }>(`/marketplace/products/${encodeURIComponent(slug)}`),
      api<{ plans: Plan[]; providers: ProviderInfo[] }>('/billing/plans'),
      api<{ access: ProductAccess }>(`/marketplace/products/${encodeURIComponent(slug)}/access`),
    ]);
    return { product: product.product, providers: methods.providers, access: access.access };
  }, slug);
  const idem = useRef(crypto.randomUUID()); // one key per checkout screen: double-clicks cannot create two payments
  const [provider, setProvider] = useState<string>();
  const [error, setError] = useState<{ message: string; paymentId?: string }>();
  const [fieldErr, setFieldErr] = useState<string>();
  const [busy, setBusy] = useState(false);

  if (s.status === 'loading') return <Spinner label="Loading checkout" />;
  if (s.status === 'error') return s.error instanceof ApiError && s.error.status === 404 ? <NotFoundState /> : <ErrorState message={s.error.message} onRetry={s.reload} />;
  const { product, providers, access } = s.data;
  if (product.isFree) return <NotFoundState />;

  const back = <p><Link to={`/marketplace/${product.slug}`}>← Back to {product.name}</Link></p>;
  if (access.owned) return <div className="container page" style={{ maxWidth: 720 }}><Alert kind="success">You already own this product. <Link to="/purchases">Go to My purchases</Link></Alert>{back}</div>;
  if (access.pendingPaymentId) return <div className="container page" style={{ maxWidth: 720 }}><Alert kind="info">You already have a payment in progress for this product. <Link to={`/billing/payments/${access.pendingPaymentId}`}>Check its status</Link></Alert>{back}</div>;
  if (!access.acquirable) return <div className="container page" style={{ maxWidth: 720 }}><Alert kind="info">This product is not available to buy right now.</Alert>{back}</div>;

  const usable = providers.filter((p) => p.currencies.includes(product.currency));
  const chosen = usable.find((p) => p.id === provider) ?? usable[0];

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!chosen) return;
    const phone = String(new FormData(e.currentTarget).get('phoneNumber') ?? '').trim();
    setError(undefined); setFieldErr(undefined);
    if (chosen.method === 'mobile_money' && !phone) return setFieldErr('Enter your M-Pesa phone number');
    setBusy(true);
    try {
      // Only WHICH product and HOW to pay is sent. The price is decided by the server.
      const r = await api<{ payment: Payment | null; action: NextAction | null }>(`/marketplace/products/${encodeURIComponent(product.slug)}/purchase`, {
        method: 'POST', body: { provider: chosen.id, idempotencyKey: idem.current, ...(chosen.method === 'mobile_money' ? { phoneNumber: phone } : {}) },
      });
      if (r.action?.type === 'redirect') window.location.assign(r.action.url);
      else if (r.payment) nav(`/billing/payments/${r.payment.id}`, { replace: true, state: { message: r.action?.message } });
    } catch (err) {
      if (err instanceof ApiError && err.details?.phoneNumber) setFieldErr(err.details.phoneNumber);
      else setError({ message: accessMessage(err), ...(err instanceof ApiError && err.details?.paymentId ? { paymentId: err.details.paymentId } : {}) });
      setBusy(false);
    }
  };

  return (
    <div className="container page" style={{ maxWidth: 720 }}>
      <div className="page-head"><h1>Checkout</h1>{back}</div>
      <Card title="Order summary">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div><strong>{product.name}</strong><p className="muted small" style={{ margin: 0 }}>{labelOf(PLATFORMS, product.platform)} · version {product.version.replace(/^v/i, '')} · by {product.publisher}</p></div>
          <div className="price" style={{ margin: 0 }} data-testid="total">{formatMoney(product.priceMinor, product.currency)}</div>
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>One-off payment. Your download unlocks as soon as the payment is confirmed.</p>
      </Card>
      <form className="stack" onSubmit={submit} noValidate style={{ marginTop: 16 }}>
        <Card title="Payment method">
          {usable.length === 0 && <Alert>No payment method is available right now. Please try again later.</Alert>}
          <div className="stack" role="radiogroup" aria-label="Payment method">
            {usable.map((p) => (
              <label key={p.id} className="check method">
                <input type="radio" name="provider" value={p.id} checked={chosen?.id === p.id} onChange={() => setProvider(p.id)} /> {p.name}
                {p.method === 'card' && <span className="muted small"> · you will be taken to our payment partner</span>}
              </label>
            ))}
          </div>
          {chosen?.method === 'mobile_money' && (
            <div style={{ marginTop: 12 }}><Field label="M-Pesa phone number" name="phoneNumber" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" hint="You will get a prompt on this phone to enter your PIN." error={fieldErr} /></div>
          )}
          {chosen?.method === 'sandbox' && <p className="alert" role="note" style={{ marginTop: 12 }}>Sandbox mode: no real money is taken. You will complete the payment with test controls on the next screen.</p>}
        </Card>
        {error && <Alert>{error.message}{error.paymentId && <> <Link to={`/billing/payments/${error.paymentId}`}>Check its status</Link></>}</Alert>}
        <Button type="submit" block loading={busy} disabled={!chosen}>Pay {formatMoney(product.priceMinor, product.currency)}</Button>
        <p className="muted small">We never see or store your card details. You get access only after the payment is confirmed by our payment partner.</p>
      </form>
    </div>
  );
}
