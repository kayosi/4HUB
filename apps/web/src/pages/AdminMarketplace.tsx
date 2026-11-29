import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { buildQuery } from '../lib/signals';
import { labelOf, PLATFORMS, priceLabel, STATUSES, type AdminProduct, type ProductPage, type ProductStatus } from '../lib/marketplace';
import { Alert, Badge, Button, ButtonLink, Spinner } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';

const PAGE = 20;

/** Administrator list of every listing, whatever its status, with the actions that change that status. */
export default function AdminMarketplace() {
  const [status, setStatus] = useState<ProductStatus | ''>('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string }>();
  const list = useAsync(() => api<ProductPage<AdminProduct>>(`/admin/marketplace/products${buildQuery({ status: status || undefined, q, limit })}`), `${status}|${q}|${limit}`);

  const act = async (p: AdminProduct, action: 'publish' | 'archive') => {
    setBusy(p.id); setFeedback(undefined);
    try {
      await api(`/admin/marketplace/products/${p.id}/${action}`, { method: 'POST' });
      setFeedback({ kind: 'success', text: `${p.name} was ${action === 'publish' ? 'published' : 'archived'}.` });
      list.reload();
    } catch (e) {
      setFeedback({ kind: 'error', text: e instanceof ApiError ? (e.details?.images ?? e.message) : 'Something went wrong. Please try again.' });
    } finally { setBusy(null); }
  };
  const search = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); setQ(String(new FormData(e.currentTarget).get('q') ?? '').trim()); setLimit(PAGE); };

  return (
    <div className="stack">
      <div className="page-head row">
        <div><h1>Marketplace listings</h1><p className="muted">Create, edit, publish and archive trading bots and Expert Advisors.</p></div>
        <div className="push"><ButtonLink to="/admin/marketplace/new">New listing</ButtonLink></div>
      </div>

      <div className="admin-market-controls">
        <form role="search" key={q} className="market-search" onSubmit={search}>
          <label htmlFor="am-q" className="sr-only">Search listings</label>
          <input id="am-q" className="input" type="search" name="q" defaultValue={q} placeholder="Search listings" maxLength={100} />
          <Button type="submit" variant="secondary">Search</Button>
        </form>
        <div className="field">
          <label htmlFor="am-status">Show</label>
          <select id="am-status" className="input" value={status} onChange={(e) => { setStatus(e.target.value as ProductStatus | ''); setLimit(PAGE); }}>
            <option value="">All listings</option>
            {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </div>
      </div>

      {feedback && <Alert kind={feedback.kind}>{feedback.text}</Alert>}
      {list.status === 'loading' && <Spinner label="Loading listings" />}
      {list.status === 'error' && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {list.status === 'ready' && list.data.products.length === 0 && (
        <EmptyState title={q || status ? 'No listings match' : 'No listings yet'} message={q || status ? 'Try a different search or status.' : 'Create the first listing to start the marketplace.'} />
      )}
      {list.status === 'ready' && list.data.products.length > 0 && (
        <ul className="admin-market-list" aria-label="Listings">
          {list.data.products.map((p) => (
            <li key={p.id} className="card admin-market-row">
              <div className="admin-market-thumb">{p.images[0] ? <img src={p.images[0].url} alt="" width="160" height="90" /> : <span className="muted small">No image</span>}</div>
              <div className="admin-market-main">
                <div className="row">
                  <Badge accent={p.status === 'published'}>{labelOf(STATUSES, p.status)}</Badge>
                  <Badge>{labelOf(PLATFORMS, p.platform)}</Badge>
                </div>
                <h3 className="product-name"><Link to={`/admin/marketplace/${p.id}/edit`}>{p.name}</Link></h3>
                <p className="muted small">{priceLabel(p)} · v{p.version.replace(/^v/i, '')} · {p.images.length} image{p.images.length === 1 ? '' : 's'}</p>
              </div>
              <div className="admin-market-actions">
                <Link className="btn btn-secondary btn-sm" to={`/admin/marketplace/${p.id}/edit`} aria-label={`Edit ${p.name}`}>Edit</Link>
                <Link className="btn btn-ghost btn-sm" to={`/marketplace/${p.slug}`} aria-label={`View ${p.name} as visitors see it`}>View</Link>
                {p.status !== 'published' && (
                  <Button small variant="secondary" loading={busy === p.id} disabled={p.images.length === 0} aria-label={`Publish ${p.name}`}
                    title={p.images.length === 0 ? 'Add at least one image before publishing' : undefined} onClick={() => act(p, 'publish')}>Publish</Button>
                )}
                {p.status !== 'archived' && <Button small variant="ghost" loading={busy === p.id} aria-label={`Archive ${p.name}`} onClick={() => act(p, 'archive')}>Archive</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.status === 'ready' && list.data.hasMore && <div className="notif-more"><Button variant="secondary" onClick={() => setLimit((n) => n + PAGE)}>Load more</Button></div>}
    </div>
  );
}
