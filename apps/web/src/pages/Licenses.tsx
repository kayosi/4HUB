import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { fmtDate } from '../lib/billing';
import { PLATFORMS, labelOf } from '../lib/marketplace';
import { licenseError, licenseExplanation, licenseLabel, licenseTone, type License } from '../lib/licenses';
import { Button, ButtonLink, Card, Spinner } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';

function CopyKey({ value }: { value: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setState('copied'); } catch { setState('failed'); }
  };
  return (
    <span className="row">
      <Button small variant="secondary" onClick={copy} aria-label="Copy licence key">{state === 'copied' ? 'Copied' : 'Copy'}</Button>
      {state === 'failed' && <span className="negative small" role="alert">Could not copy. Select the key and copy it manually.</span>}
    </span>
  );
}

function LicenseCard({ l }: { l: License }) {
  const note = licenseExplanation(l);
  return (
    <article className="purchase-card" aria-label={`${l.product.name} licence`}>
      <header className="purchase-head">
        <div>
          <h2 style={{ margin: 0 }}>{l.product.name}</h2>
          <p className="muted small" style={{ margin: 0 }}>{labelOf(PLATFORMS, l.product.platform)} · version {l.product.version.replace(/^v/i, '')}</p>
        </div>
        <span className={`badge ${licenseTone(l.status)}`}>{licenseLabel(l.status)}</span>
      </header>
      <div className="license-key-row">
        <code className="license-key" aria-label="Licence key">{l.licenseKey}</code>
        <CopyKey value={l.licenseKey} />
      </div>
      <dl className="kv">
        <div><dt>Issued</dt><dd>{fmtDate(l.issuedAt)}</dd></div>
        <div><dt>Expires</dt><dd>{l.expiresAt ? fmtDate(l.expiresAt) : 'Never'}</dd></div>
        <div><dt>Last checked</dt><dd>{l.lastValidatedAt ? fmtDate(l.lastValidatedAt) : 'Not used yet'}</dd></div>
      </dl>
      {note && <p className="small muted" role="note">{note}</p>}
    </article>
  );
}

/** The member's licences. Keep the key private: anyone who has it can run the bot. */
export default function Licenses() {
  const s = useAsync(() => api<{ licenses: License[] }>('/marketplace/licenses'));
  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <div className="page-head">
        <h1>My licences</h1>
        <p className="muted">Paste a licence key into your bot to activate it. Keep keys private. <Link to="/purchases">Your purchases and downloads</Link></p>
      </div>
      {s.status === 'loading' && <Spinner label="Loading your licences" />}
      {s.status === 'error' && <ErrorState message={licenseError(s.error)} onRetry={s.reload} />}
      {s.status === 'ready' && s.data.licenses.length === 0 && (
        <Card><EmptyState title="No licences yet" message="A licence is issued automatically when you buy or add a product." action={<ButtonLink to="/marketplace" variant="secondary">Browse the marketplace</ButtonLink>} /></Card>
      )}
      {s.status === 'ready' && s.data.licenses.length > 0 && <div className="stack">{s.data.licenses.map((l) => <LicenseCard key={l.id} l={l} />)}</div>}
    </div>
  );
}
