import { useState } from 'react';
import { Button } from '../ui';
import { accessMessage, downloadFile, formatBytes, type BuyerFile } from '../../lib/purchases';

/** One downloadable file with its own busy and error state. `url` is always a server-gated endpoint, never a storage path. */
export function DownloadRow({ file, url, onDone }: { file: BuyerFile; url: string; onDone?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true); setError('');
    try { await downloadFile(url, file.name); onDone?.(); } catch (e) { setError(accessMessage(e)); } finally { setBusy(false); }
  };
  return (
    <li className="file-row">
      <div className="file-info"><span className="file-name">{file.name}</span><span className="muted small">{formatBytes(file.sizeBytes)}</span></div>
      <Button small loading={busy} onClick={go} aria-label={`Download ${file.name}`}>Download</Button>
      {error && <p className="file-error negative small" role="alert">{error}</p>}
    </li>
  );
}
