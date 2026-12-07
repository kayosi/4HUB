import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { useAuth } from '../auth/AuthContext';
import {
  availabilityNote, AVAILABILITIES, CATEGORIES, KINDS, labelOf, PLATFORMS, priceLabel, STATUSES, type ProductDetail,
} from '../lib/marketplace';
import { Alert, Badge, ButtonLink, Card, Spinner } from '../components/ui';
import { ErrorState, NotFoundState } from '../components/ui/states';
import { ProductAccess } from '../components/marketplace/ProductAccess';
import { VersionHistory } from '../components/marketplace/VersionHistory';
import { Reviews } from '../components/marketplace/Reviews';

function Gallery({ product }: { product: ProductDetail }) {
  const [index, setIndex] = useState(0);
  const images = product.images;
  if (images.length === 0) return <div className="gallery-main gallery-empty" role="img" aria-label="No preview images yet">No preview images yet</div>;
  const shown = images[Math.min(index, images.length - 1)]!;
  return (
    <div className="gallery">
      <div className="gallery-main"><img src={shown.url} alt={shown.altText} width="960" height="540" /></div>
      {images.length > 1 && (
        <div className="gallery-thumbs" role="group" aria-label="Screenshots">
          {images.map((img, i) => (
            <button key={img.id} type="button" className="gallery-thumb" aria-pressed={i === index} aria-label={`Show screenshot ${i + 1} of ${images.length}: ${img.altText}`} onClick={() => setIndex(i)}>
              <img src={img.url} alt="" loading="lazy" width="160" height="90" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One listing in full. Published products are public; an administrator can also preview drafts and archived listings here. */
export default function MarketplaceProduct() {
  const { slug = '' } = useParams();
  const { user } = useAuth();
  const res = useAsync(() => api<{ product: ProductDetail }>(`/marketplace/products/${encodeURIComponent(slug)}`), `${slug}:${user?.id ?? 'visitor'}`);

  if (res.status === 'loading') return <Spinner label="Loading product" />;
  if (res.status === 'error') {
    return res.error instanceof ApiError && res.error.status === 404 ? <NotFoundState /> : <ErrorState message={res.error.message} onRetry={res.reload} />;
  }
  const p = res.data.product;
  const preview = p.status !== 'published';
  return (
    <div className="stack">
      <p className="small"><Link to="/marketplace">← Marketplace</Link></p>
      {preview && (
        <Alert kind="info">
          <strong>{labelOf(STATUSES, p.status)} preview.</strong> This listing is not visible to the public.{' '}
          {user?.role === 'admin' && <Link to="/admin/marketplace">Manage listings</Link>}
        </Alert>
      )}

      <div className="product-layout">
        <Gallery product={p} />
        <div className="stack product-info">
          <div className="row">
            <Badge accent>{labelOf(PLATFORMS, p.platform)}</Badge>
            <Badge>{labelOf(KINDS, p.kind)}</Badge>
            <Badge>{labelOf(CATEGORIES, p.category)}</Badge>
          </div>
          <div>
            <h1 style={{ margin: 0 }}>{p.name}</h1>
            <p className="muted" style={{ margin: 0 }}>by {p.publisher} · version {p.version.replace(/^v/i, '')}</p>
          </div>
          <p>{p.summary}</p>

          <Card title="Price and availability">
            <p className="product-price-large" aria-label={`Price: ${priceLabel(p)}`}>{priceLabel(p)}</p>
            <p className="product-avail" data-availability={p.availability}><strong>{labelOf(AVAILABILITIES, p.availability)}.</strong> <span className="muted">{availabilityNote(p.availability)}</span></p>
            <ProductAccess product={p} />
          </Card>
          {user?.role === 'admin' && <ButtonLink to={`/admin/marketplace/${p.id}/edit`} variant="secondary" small>Edit this listing</ButtonLink>}
        </div>
      </div>

      <Card title="About this product">
        <div className="product-description">{p.description.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>)}</div>
      </Card>

      <VersionHistory product={p} />

      <Reviews product={p} />

      <Card title="Details">
        <dl className="facts">
          <div><dt>Platform</dt><dd>{labelOf(PLATFORMS, p.platform)}</dd></div>
          <div><dt>Type</dt><dd>{labelOf(KINDS, p.kind)}</dd></div>
          <div><dt>Category</dt><dd>{labelOf(CATEGORIES, p.category)}</dd></div>
          <div><dt>Version</dt><dd>{p.version.replace(/^v/i, '')}</dd></div>
          <div><dt>Publisher</dt><dd>{p.publisher}</dd></div>
          <div><dt>Price</dt><dd>{priceLabel(p)}</dd></div>
          <div><dt>Availability</dt><dd>{labelOf(AVAILABILITIES, p.availability)}</dd></div>
          {p.publishedAt && <div><dt>Listed</dt><dd><time dateTime={p.publishedAt}>{new Date(p.publishedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</time></dd></div>}
        </dl>
      </Card>
    </div>
  );
}
