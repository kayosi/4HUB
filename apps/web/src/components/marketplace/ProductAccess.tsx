import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { useAuth } from '../../auth/AuthContext';
import { priceLabel, type ProductDetail } from '../../lib/marketplace';
import { accessMessage, buyerDownloadUrl, type ProductAccess as Access } from '../../lib/purchases';
import { Alert, Button, ButtonLink } from '../ui';
import { Spinner } from '../ui';
import { DownloadRow } from './DownloadButton';

/** What the signed-in member can do with this product, decided by the server's access answer (the buttons are only a convenience). */
function MemberAccess({ product }: { product: ProductDetail }) {
  const { user } = useAuth();
  const res = useAsync(() => api<{ access: Access }>(`/marketplace/products/${encodeURIComponent(product.slug)}/access`), `${product.slug}:${user?.id}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (res.status === 'loading') return <Spinner label="Checking your access" />;
  if (res.status === 'error') return <Alert>{accessMessage(res.error)} <Button small variant="ghost" onClick={res.reload}>Retry</Button></Alert>;
  const a = res.data.access;

  const getFree = async () => {
    setBusy(true); setError('');
    try { await api(`/marketplace/products/${encodeURIComponent(product.slug)}/purchase`, { method: 'POST', body: {} }); res.reload(); }
    catch (e) { setError(accessMessage(e)); } finally { setBusy(false); }
  };

  if (a.owned) {
    return (
      <div className="stack" data-testid="owned">
        {a.downloadsPaused && <Alert>Downloads are paused because your licence is not active. Check <Link to="/licenses">My licences</Link> or contact support.</Alert>}
        <Alert kind="success"><strong>You own this product.</strong> Download it below, or find it later under <Link to="/purchases">My purchases</Link>. Your licence key is under <Link to="/licenses">My licences</Link>.</Alert>
        <ul className="file-list" aria-label="Your files">{a.files.map((f) => <DownloadRow key={f.id} file={f} url={buyerDownloadUrl(product.slug, f.id)} />)}</ul>
      </div>
    );
  }
  if (a.pendingPaymentId) {
    return <Alert kind="info"><strong>Payment in progress.</strong> Your download unlocks when the payment is confirmed. <Link to={`/billing/payments/${a.pendingPaymentId}`}>Check payment status</Link></Alert>;
  }
  if (!a.acquirable) return <p className="muted small" role="note">This product is not available to get right now.</p>;
  return (
    <div className="stack">
      {error && <Alert>{error}</Alert>}
      {product.isFree
        ? <Button block loading={busy} onClick={getFree}>Get for free</Button>
        : <ButtonLink to={`/marketplace/${encodeURIComponent(product.slug)}/checkout`} block>Buy for {priceLabel(product)}</ButtonLink>}
      <p className="muted small">{product.isFree ? 'Free products are added to your purchases straight away.' : 'You can download it as soon as your payment is confirmed.'}</p>
    </div>
  );
}

export function ProductAccess({ product }: { product: ProductDetail }) {
  const { user } = useAuth();
  if (!product.purchasable) return <p className="muted small" role="note">This product is not available to get right now.</p>;
  if (!user) {
    return (
      <div className="stack">
        <p className="muted small">Create a free account or sign in to {product.isFree ? 'get' : 'buy'} this product.</p>
        <div className="row"><ButtonLink to="/login">Sign in</ButtonLink><ButtonLink to="/register" variant="secondary">Create account</ButtonLink></div>
      </div>
    );
  }
  return <MemberAccess product={product} />;
}
