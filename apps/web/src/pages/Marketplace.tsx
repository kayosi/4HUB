import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { buildQuery } from '../lib/signals';
import { AVAILABILITIES, CATEGORIES, KINDS, PLATFORMS, PRICINGS, SORTS, type ProductCard, type ProductPage } from '../lib/marketplace';
import ProductCardView from '../components/marketplace/ProductCardView';
import { Alert, Button, Spinner } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';

const PAGE = 12;
const FILTERS = ['platform', 'kind', 'category', 'pricing', 'availability'] as const;
type FilterKey = (typeof FILTERS)[number];
const OPTIONS: Record<FilterKey, { label: string; all: string; items: { id: string; label: string }[] }> = {
  platform: { label: 'Platform', all: 'All platforms', items: PLATFORMS },
  kind: { label: 'Type', all: 'All types', items: KINDS },
  category: { label: 'Category', all: 'All categories', items: CATEGORIES },
  pricing: { label: 'Price', all: 'Free and paid', items: PRICINGS },
  availability: { label: 'Availability', all: 'Any availability', items: AVAILABILITIES },
};

interface View { key: string; phase: 'ready' | 'error'; items: ProductCard[]; total: number; hasMore: boolean; error: string }

/**
 * The public marketplace. Anyone can browse; the search, filters and sort live in the address bar, so a result can be shared and the
 * back button works. Only published products are ever returned by the server.
 */
export default function Marketplace() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const sort = params.get('sort') ?? 'newest';
  const active = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? ''])) as Record<FilterKey, string>;
  const hasFilters = !!q || FILTERS.some((k) => active[k]) || sort !== 'newest';
  const key = params.toString();

  const [view, setView] = useState<View | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');
  const queryFor = (offset: number) => `/marketplace/products${buildQuery({ q, ...active, sort: sort === 'newest' ? undefined : sort, limit: PAGE, offset: offset || undefined })}`;

  // First page, again whenever the search, a filter or the sort changes (or the visitor retries).
  useEffect(() => {
    let alive = true;
    api<ProductPage>(`/marketplace/products${buildQuery({ q: params.get('q') ?? '', ...Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? ''])), sort: (params.get('sort') ?? 'newest') === 'newest' ? undefined : params.get('sort') ?? undefined, limit: PAGE })}`).then(
      (p) => { if (alive) setView({ key, phase: 'ready', items: p.products, total: p.total, hasMore: p.hasMore, error: '' }); },
      (e: unknown) => { if (alive) setView({ key, phase: 'error', items: [], total: 0, hasMore: false, error: e instanceof ApiError ? e.message : 'Could not load the marketplace.' }); },
    );
    return () => { alive = false; };
  }, [key, attempt, params]);

  const current = view && view.key === key ? view : null; // a result for an older search is never shown as the current one

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) { if (v && !(k === 'sort' && v === 'newest')) next.set(k, v); else next.delete(k); }
    setMoreError('');
    setParams(next);
  };
  const submitSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    update({ q: String(new FormData(e.currentTarget).get('q') ?? '').trim() });
  };
  const loadMore = async () => {
    if (!current) return;
    setLoadingMore(true); setMoreError('');
    try {
      const p = await api<ProductPage>(queryFor(current.items.length));
      setView((v) => (v && v.key === key ? { ...v, items: [...v.items, ...p.products.filter((n) => !v.items.some((x) => x.id === n.id))], hasMore: p.hasMore, total: p.total } : v));
    } catch (e) { setMoreError(e instanceof ApiError ? e.message : 'Could not load more products.'); } finally { setLoadingMore(false); }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>Marketplace</h1>
        <p className="muted">Trading bots and Expert Advisors for MetaTrader 4, MetaTrader 5 and cTrader.</p>
      </div>

      <form role="search" key={q} className="market-search" onSubmit={submitSearch}>
        <label htmlFor="market-q" className="sr-only">Search the marketplace</label>
        <input id="market-q" className="input" type="search" name="q" defaultValue={q} maxLength={100} placeholder="Search by name, publisher or strategy" />
        <Button type="submit">Search</Button>
      </form>

      <div className="market-filters" role="group" aria-label="Filters">
        {FILTERS.map((k) => (
          <div className="field" key={k}>
            <label htmlFor={`f-${k}`}>{OPTIONS[k].label}</label>
            <select id={`f-${k}`} className="input" value={active[k]} onChange={(e) => update({ [k]: e.target.value })}>
              <option value="">{OPTIONS[k].all}</option>
              {OPTIONS[k].items.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
        ))}
        <div className="field">
          <label htmlFor="f-sort">Sort by</label>
          <select id="f-sort" className="input" value={sort} onChange={(e) => update({ sort: e.target.value })}>
            {SORTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>
        {hasFilters && <Button variant="ghost" small onClick={() => { setMoreError(''); setParams(new URLSearchParams()); }}>Clear all</Button>}
      </div>

      {!current && <Spinner label="Loading products" />}
      {current?.phase === 'error' && <ErrorState message={current.error} onRetry={() => { setView(null); setAttempt((a) => a + 1); }} />}
      {current?.phase === 'ready' && (
        <>
          <p className="muted" role="status">{current.total === 0 ? 'No products found' : `Showing ${current.items.length} of ${current.total} product${current.total === 1 ? '' : 's'}`}</p>
          {current.items.length === 0 ? (
            <EmptyState
              title={hasFilters ? 'No products match your search' : 'No products yet'}
              message={hasFilters ? 'Try different words, or remove a filter.' : 'Listings will appear here as they are published.'}
              action={hasFilters ? <Button variant="secondary" small onClick={() => setParams(new URLSearchParams())}>Clear search and filters</Button> : undefined}
            />
          ) : (
            <ul className="product-grid" aria-label="Products">
              {current.items.map((p) => <li key={p.id}><ProductCardView p={p} /></li>)}
            </ul>
          )}
          {moreError && <Alert>{moreError}</Alert>}
          {current.hasMore && <div className="notif-more"><Button variant="secondary" loading={loadingMore} onClick={loadMore}>{moreError ? 'Try again' : 'Load more'}</Button></div>}
        </>
      )}
    </div>
  );
}
