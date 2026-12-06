import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { fmtDate } from '../lib/billing';
import { labelOf, PLATFORMS, KINDS } from '../lib/marketplace';
import { accessMessage, amountLabel, buyerDownloadUrl, PURCHASE_LABEL, purchaseTone, type PurchaseItem, type PurchasePage } from '../lib/purchases';
import { Alert, Button, ButtonLink, Card, Spinner } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';
import { DownloadRow } from '../components/marketplace/DownloadButton';

const PAGE = 10;

function PurchaseCard({ item, onDownloaded }: { item: PurchaseItem; onDownloaded: () => void }) {
  const p = item.product;
  return (
    <article className="purchase-card" aria-label={p.name}>
      <header className="purchase-head">
        <div>
          <h2 style={{ margin: 0 }}>{item.listed ? <Link to={`/marketplace/${p.slug}`}>{p.name}</Link> : p.name}</h2>
          <p className="muted small" style={{ margin: 0 }}>{labelOf(PLATFORMS, p.platform)} · {labelOf(KINDS, p.kind)} · version {p.version.replace(/^v/i, '')}</p>
        </div>
        <span className={`badge ${purchaseTone(item.status)}`}>{PURCHASE_LABEL[item.status]}</span>
      </header>
      <dl className="kv">
        <div><dt>Price</dt><dd>{amountLabel(item)}</dd></div>
        <div><dt>Date</dt><dd>{fmtDate(item.createdAt)}</dd></div>
        <div><dt>Downloads</dt><dd>{item.downloadCount}{item.lastDownloadedAt ? ` · last ${fmtDate(item.lastDownloadedAt)}` : ''}</dd></div>
      </dl>
      {item.hasAccess && (item.files.length === 0
        ? <p className="muted small" role="note">No files are attached to this product at the moment.</p>
        : <ul className="file-list" aria-label={`Files for ${p.name}`}>{item.files.map((f) => <DownloadRow key={f.id} file={f} url={buyerDownloadUrl(p.slug, f.id)} onDone={onDownloaded} />)}</ul>)}
      {item.status === 'pending' && item.paymentId && <p className="small">Waiting for payment confirmation. <Link to={`/billing/payments/${item.paymentId}`}>Check payment status</Link></p>}
      {(item.status === 'failed' || item.status === 'cancelled') && <p className="small muted">{item.status === 'failed' ? 'The payment did not go through, so nothing was charged for access.' : 'This payment was cancelled.'} {item.listed && <Link to={`/marketplace/${p.slug}`}>Try again</Link>}</p>}
      {item.status === 'refunded' && <p className="small muted">This purchase was refunded and the download is no longer available. {item.listed && <Link to={`/marketplace/${p.slug}`}>View product</Link>}</p>}
    </article>
  );
}

/** The member's purchase history, with downloads for everything they currently own. Access shown here is always re-decided by the server. */
export default function Purchases() {
  const [items, setItems] = useState<PurchaseItem[]>([]);
  const [meta, setMeta] = useState<{ total: number; hasMore: boolean }>();
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    api<PurchasePage>(`/marketplace/purchases?limit=${PAGE}&offset=0`)
      .then((r) => { if (live) { setItems(r.purchases); setMeta({ total: r.total, hasMore: r.hasMore }); setState('ready'); } })
      .catch((e) => { if (live) { setError(accessMessage(e)); setState('error'); } });
    return () => { live = false; };
  }, [nonce]);

  const loadMore = async () => {
    setMore(true);
    try {
      const r = await api<PurchasePage>(`/marketplace/purchases?limit=${PAGE}&offset=${items.length}`);
      setItems((cur) => [...cur, ...r.purchases]); setMeta({ total: r.total, hasMore: r.hasMore });
    } catch (e) { setError(accessMessage(e)); } finally { setMore(false); }
  };

  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <div className="page-head"><h1>My purchases</h1><p className="muted">Your bots and Expert Advisors, with their downloads. <Link to="/licenses">Your licence keys</Link></p></div>
      {state === 'loading' && <Spinner label="Loading your purchases" />}
      {state === 'error' && <ErrorState message={error} onRetry={() => { setState('loading'); setNonce((n) => n + 1); }} />}
      {state === 'ready' && items.length === 0 && <Card><EmptyState title="No purchases yet" message="Products you buy or add for free will appear here." action={<ButtonLink to="/marketplace" variant="secondary">Browse the marketplace</ButtonLink>} /></Card>}
      {state === 'ready' && items.length > 0 && (
        <>
          <p className="muted small" role="status">Showing {items.length} of {meta?.total ?? items.length}</p>
          <div className="stack">{items.map((i) => <PurchaseCard key={i.id} item={i} onDownloaded={() => setNonce((n) => n + 1)} />)}</div>
          {error && <Alert>{error}</Alert>}
          {meta?.hasMore && <Button variant="secondary" loading={more} onClick={loadMore}>Load more</Button>}
        </>
      )}
    </div>
  );
}
