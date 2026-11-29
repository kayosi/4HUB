import { Link } from 'react-router-dom';
import { availabilityNote, AVAILABILITIES, KINDS, labelOf, PLATFORMS, priceLabel, type ProductCard } from '../../lib/marketplace';
import { Badge } from '../ui';

/** One listing on the browse page. The whole card's name is the link; everything else is plain text. */
export default function ProductCardView({ p }: { p: ProductCard }) {
  return (
    <article className="product-card" aria-label={p.name}>
      <Link to={`/marketplace/${p.slug}`} className="product-cover" tabIndex={-1} aria-hidden="true">
        {p.cover
          ? <img src={p.cover.url} alt="" loading="lazy" width="640" height="360" />
          : <span className="product-cover-empty">No preview</span>}
      </Link>
      <div className="product-body">
        <div className="row">
          <Badge accent>{labelOf(PLATFORMS, p.platform)}</Badge>
          <Badge>{labelOf(KINDS, p.kind)}</Badge>
        </div>
        <h3 className="product-name"><Link to={`/marketplace/${p.slug}`}>{p.name}</Link></h3>
        <p className="product-summary">{p.summary}</p>
        <p className="muted small">{p.publisher} · v{p.version.replace(/^v/i, '')}</p>
        <div className="product-foot">
          <strong className="product-price">{priceLabel(p)}</strong>
          <span className="product-avail" data-availability={p.availability}>
            <span className="sr-only">Availability: </span>{labelOf(AVAILABILITIES, p.availability)}
            <span className="sr-only">. {availabilityNote(p.availability)}</span>
          </span>
        </div>
      </div>
    </article>
  );
}
