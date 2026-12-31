import { Link, useParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { Alert, Spinner } from '../../components/ui';
import { ErrorState } from '../../components/ui/states';

interface Cert { number: string; code: string; name: string; program: string; title: string; awardedAt: string; issuer: string; status: 'valid' | 'revoked'; verifyUrl?: string }

const Sheet = ({ c }: { c: Cert }) => (
  <article className="card certificate">
    <p>{c.issuer}</p>
    <h2>{c.title}</h2>
    <p className="certificate-name">{c.name}</p>
    <p>{c.program}</p>
    <p className="muted small">Awarded {c.awardedAt.slice(0, 10)}. Certificate number {c.number}.</p>
    <p className="muted small">A course completion certificate, not a government or regulated professional qualification.</p>
  </article>
);

export default function CertificatePage() {
  const data = useAsync(() => api<{ certificate: Cert | null }>('/academy/certificate'));
  if (data.status === 'loading') return <Spinner label="Loading your certificate" />;
  if (data.status === 'error') return <ErrorState message={data.error.message} onRetry={data.reload} />;
  const c = data.data.certificate;
  return (
    <div className="stack">
      <div className="page-head"><h1>My Certificate</h1></div>
      {!c ? <div className="card stack"><h2>Locked</h2><p>Pass the Demo Challenge to receive your certificate.</p><p><Link to="/academy/challenge">Open the Demo Challenge</Link></p></div> : (
        <>
          {c.status === 'revoked' && <Alert>This certificate has been revoked.</Alert>}
          <Sheet c={c} />
          {c.status === 'valid' && <div className="row"><a className="btn btn-cta" href="/api/academy/certificate/pdf" download>Download PDF</a><span className="muted small">Open the PDF to print it.</span></div>}
          <p>Verification code: <code className="wrap">{c.code}</code></p>
          <p><Link to={`/verify/${c.code}`}>Open the public verification page</Link></p>
        </>
      )}
    </div>
  );
}

export function VerifyPage() {
  const { code = '' } = useParams();
  const data = useAsync(() => api<{ certificate: Cert }>(`/certificates/verify/${encodeURIComponent(code)}`), code);
  return (
    <div className="container page stack">
      <h1>Certificate verification</h1>
      {data.status === 'loading' && <Spinner label="Checking the certificate" />}
      {data.status === 'error' && <ErrorState message={data.error.message} onRetry={data.reload} />}
      {data.status === 'ready' && (
        <>
          <Alert kind={data.data.certificate.status === 'valid' ? 'success' : 'error'}>{data.data.certificate.status === 'valid' ? 'This certificate is genuine and valid.' : 'This certificate has been revoked and is no longer valid.'}</Alert>
          <Sheet c={data.data.certificate} />
        </>
      )}
    </div>
  );
}
