import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { useAuth } from '../../auth/AuthContext';
import type { ProductDetail } from '../../lib/marketplace';
import { buyerDownloadUrl } from '../../lib/purchases';
import { fmtDay, type VersionList } from '../../lib/versions';
import { Badge, Button, Card, Spinner } from '../ui';
import { DownloadRow } from './DownloadButton';

/** Release history and notes for a listing. Anyone can read the notes; only owners see downloads, and withdrawn releases only they can see. */
export function VersionHistory({ product }: { product: ProductDetail }) {
  const { user } = useAuth();
  const res = useAsync(() => api<VersionList>(`/marketplace/products/${encodeURIComponent(product.slug)}/versions`), `${product.slug}:${user?.id}`);
  return (
    <Card title="Version history">
      {res.status === 'loading' && <Spinner label="Loading versions" />}
      {res.status === 'error' && <p role="alert" className="negative">Could not load the version history. <Button small variant="ghost" onClick={res.reload}>Try again</Button></p>}
      {res.status === 'ready' && res.data.versions.length === 0 && <p className="muted">No releases have been published for this product yet.</p>}
      {res.status === 'ready' && res.data.versions.length > 0 && (
        <ol className="version-list" aria-label="Versions">
          {res.data.versions.map((v) => (
            <li key={v.id} className="version-item" aria-label={`Version ${v.version.replace(/^v/i, '')}`}>
              <header className="purchase-head">
                <h3 style={{ margin: 0 }}>Version {v.version.replace(/^v/i, '')}</h3>
                <span className="row">
                  {v.status === 'withdrawn' ? <Badge>Withdrawn</Badge> : v.isLatest ? <Badge accent>Latest</Badge> : <Badge>Previous version</Badge>}
                </span>
              </header>
              <p className="muted small" style={{ margin: 0 }}>Released <time dateTime={v.releaseDate}>{fmtDay(v.releaseDate)}</time>{v.platformNotes ? ` · ${v.platformNotes}` : ''}</p>
              {v.releaseNotes && <p className="plain-text">{v.releaseNotes}</p>}
              {v.status === 'withdrawn' && <p className="small muted" role="note">This version was withdrawn and can no longer be downloaded. Please use the latest version.</p>}
              {v.status === 'published' && v.files && v.files.length > 0 && (
                <ul className="file-list" aria-label={`Files for version ${v.version.replace(/^v/i, '')}`}>
                  {v.files.map((f) => <DownloadRow key={f.id} file={f} url={buyerDownloadUrl(product.slug, f.id)} />)}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
