import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { adminDownloadUrl, downloadFile, FILE_EXTENSIONS, formatBytes } from '../../lib/purchases';
import { fmtDay, VERSION_LABEL, versionTone, type AdminVersion } from '../../lib/versions';
import { Alert, Button, Card, Spinner } from '../ui';
import { ErrorState } from '../ui/states';

type FieldErrors = Partial<Record<'version' | 'releaseDate' | 'releaseNotes' | 'platformNotes' | 'form', string>>;
const today = () => new Date().toISOString().slice(0, 10);
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const fieldErrors = (e: unknown): FieldErrors => {
  const d = e instanceof ApiError ? e.details : undefined;
  return d && (d.version || d.releaseDate || d.releaseNotes || d.platformNotes) ? { ...d } : { form: message(e) };
};

function VersionForm({ initial, lockedNumber, submitLabel, onSubmit, onCancel }: {
  initial?: AdminVersion; lockedNumber?: boolean; submitLabel: string; onSubmit: (v: Record<string, string>) => Promise<void>; onCancel: () => void;
}) {
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const id = initial?.id ?? 'new';
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = { version: String(f.get('version') ?? '').trim(), releaseDate: String(f.get('releaseDate') ?? ''), platformNotes: String(f.get('platformNotes') ?? '').trim(), releaseNotes: String(f.get('releaseNotes') ?? '').trim() };
    if (!lockedNumber && !v.version) return setErrors({ version: 'Required' });
    setBusy(true); setErrors({});
    try { await onSubmit(v); } catch (err) { setErrors(fieldErrors(err)); setBusy(false); }
  };
  return (
    <form className="stack" onSubmit={submit} noValidate aria-label={initial ? 'Edit version' : 'New version'}>
      <div className="field">
        <label htmlFor={`v-num-${id}`}>Version number</label>
        <input id={`v-num-${id}`} className="input" name="version" defaultValue={initial?.version} disabled={lockedNumber} maxLength={20} placeholder="1.2.0" />
        {errors.version && <span className="field-error" role="alert">{errors.version}</span>}
      </div>
      <div className="field">
        <label htmlFor={`v-date-${id}`}>Release date</label>
        <input id={`v-date-${id}`} className="input" type="date" name="releaseDate" defaultValue={initial?.releaseDate ?? today()} disabled={lockedNumber} />
        {errors.releaseDate && <span className="field-error" role="alert">{errors.releaseDate}</span>}
      </div>
      <div className="field">
        <label htmlFor={`v-plat-${id}`}>Supported platform notes (optional)</label>
        <input id={`v-plat-${id}`} className="input" name="platformNotes" defaultValue={initial?.platformNotes} maxLength={200} placeholder="MetaTrader 4 build 1400 or newer" />
        {errors.platformNotes && <span className="field-error" role="alert">{errors.platformNotes}</span>}
      </div>
      <div className="field">
        <label htmlFor={`v-notes-${id}`}>Release notes (optional)</label>
        <textarea id={`v-notes-${id}`} className="input" name="releaseNotes" rows={5} defaultValue={initial?.releaseNotes} maxLength={5000} />
        {errors.releaseNotes && <span className="field-error" role="alert">{errors.releaseNotes}</span>}
      </div>
      {errors.form && <Alert>{errors.form}</Alert>}
      <div className="row"><Button type="submit" small loading={busy}>{submitLabel}</Button><Button type="button" small variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

function VersionCard({ v, productId, maxMb, onChanged }: { v: AdminVersion; productId: string; maxMb: number; onChanged: (text?: string) => void }) {
  const [mode, setMode] = useState<null | 'edit' | 'withdraw' | 'delete'>(null);
  const [chosen, setChosen] = useState<File[]>([]);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [inputKey, setInputKey] = useState(0);
  const url = `/admin/marketplace/versions/${v.id}`;
  const run = async (key: string, fn: () => Promise<void>) => { setBusy(key); setProblem(''); try { await fn(); } catch (e) { setProblem(message(e)); } finally { setBusy(null); } };
  const draft = v.status === 'draft';

  const choose = (list: FileList | null) => {
    const f = Array.from(list ?? []); setChosen([]);
    if (f.length === 0) return setProblem('');
    const bad = f.find((x) => !FILE_EXTENSIONS.includes(x.name.split('.').pop()?.toLowerCase() ?? ''));
    if (bad) return setProblem(`“${bad.name}” is not an allowed file type.`);
    const big = f.find((x) => x.size > maxMb * 1024 * 1024);
    if (big) return setProblem(`“${big.name}” is larger than ${maxMb} MB.`);
    setProblem(''); setChosen(f);
  };
  const upload = () => run('upload', async () => {
    const form = new FormData(); for (const f of chosen) form.append('files', f);
    await api(`${url}/files`, { method: 'POST', body: form });
    setChosen([]); setInputKey((k) => k + 1); onChanged();
  });

  return (
    <li className="purchase-card" aria-label={`Version ${v.version}`}>
      <header className="purchase-head">
        <div><strong>Version {v.version.replace(/^v/i, '')}</strong>{v.isLatest && <span className="badge badge-accent" style={{ marginLeft: 8 }}>Latest</span>}<p className="muted small" style={{ margin: 0 }}>Released {fmtDay(v.releaseDate)}</p></div>
        <span className={`badge ${versionTone(v.status)}`}>{VERSION_LABEL[v.status]}</span>
      </header>
      {v.platformNotes && <p className="small muted" style={{ margin: 0 }}>{v.platformNotes}</p>}
      {v.releaseNotes && <p className="plain-text small">{v.releaseNotes}</p>}
      {v.status === 'withdrawn' && v.withdrawNote && <p className="small muted">Withdrawn: {v.withdrawNote}</p>}

      <ul className="file-list" aria-label={`Files for version ${v.version}`}>
        {v.files.map((f) => (
          <li key={f.id} className="file-row">
            <div className="file-info"><span className="file-name">{f.name}</span><span className="muted small">{formatBytes(f.sizeBytes)}</span></div>
            <div className="row">
              <Button small variant="secondary" loading={busy === `dl-${f.id}`} aria-label={`Check download of ${f.name}`} onClick={() => run(`dl-${f.id}`, () => downloadFile(adminDownloadUrl(productId, f.id), f.name))}>Check download</Button>
              {draft && <Button small variant="ghost" loading={busy === `rm-${f.id}`} aria-label={`Remove ${f.name} from version ${v.version}`} onClick={() => run(`rm-${f.id}`, async () => { await api(`${url}/files/${f.id}`, { method: 'DELETE' }); onChanged(); })}>Remove</Button>}
            </div>
          </li>
        ))}
      </ul>
      {draft && v.files.length < 5 && (
        <div className="stack">
          <label htmlFor={`vf-${v.id}`}>Add files to this version</label>
          <input id={`vf-${v.id}`} key={inputKey} type="file" multiple accept={FILE_EXTENSIONS.map((e) => `.${e}`).join(',')} onChange={(e) => choose(e.target.files)} />
          {chosen.length > 0 && <div><Button small loading={busy === 'upload'} onClick={upload}>{`Upload ${chosen.length} file${chosen.length === 1 ? '' : 's'}`}</Button></div>}
        </div>
      )}
      {!draft && <p className="muted small">Files are frozen once a version is published. To replace one, withdraw this version and publish a new one.</p>}
      {problem && <Alert>{problem}</Alert>}

      {mode === 'edit' && <VersionForm initial={v} lockedNumber={!draft} submitLabel="Save changes" onCancel={() => setMode(null)}
        onSubmit={async (f) => { await api(url, { method: 'PATCH', body: draft ? f : { releaseNotes: f.releaseNotes, platformNotes: f.platformNotes } }); setMode(null); onChanged(); }} />}
      {mode === 'withdraw' && (
        <form className="stack" aria-label="Withdraw version" onSubmit={(e) => { e.preventDefault(); if (note.trim().length < 3) return setProblem('Give a short reason (at least 3 characters).'); void run('withdraw', async () => { await api(`${url}/withdraw`, { method: 'POST', body: { note: note.trim() } }); setMode(null); setNote(''); onChanged(`Version ${v.version} withdrawn.`); }); }}>
          <div className="field"><label htmlFor={`wd-${v.id}`}>Reason (kept in the audit log, not shown to buyers)</label><input id={`wd-${v.id}`} className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></div>
          <p className="small negative" role="note">Nobody will be able to download this version. Owners will see it marked as withdrawn.</p>
          <div className="row"><Button type="submit" small loading={busy === 'withdraw'}>Confirm withdraw</Button><Button type="button" small variant="ghost" onClick={() => setMode(null)}>Cancel</Button></div>
        </form>
      )}
      {mode === 'delete' && (
        <div className="row" role="group" aria-label={`Confirm deleting version ${v.version}`}>
          <span className="small">Delete this draft and its files?</span>
          <Button small variant="secondary" loading={busy === 'delete'} onClick={() => run('delete', async () => { await api(url, { method: 'DELETE' }); onChanged(`Draft ${v.version} deleted.`); })}>Yes, delete</Button>
          <Button small variant="ghost" onClick={() => setMode(null)}>Cancel</Button>
        </div>
      )}

      {mode === null && (
        <div className="row">
          {v.status !== 'published' && <Button small loading={busy === 'publish'} disabled={v.files.length === 0} onClick={() => run('publish', async () => { await api(`${url}/publish`, { method: 'POST' }); onChanged(`Version ${v.version} published.`); })}>{v.status === 'withdrawn' ? 'Publish again' : 'Publish'}</Button>}
          {v.status === 'draft' && v.files.length === 0 && <span className="muted small">Add a file to publish.</span>}
          <Button small variant="secondary" onClick={() => setMode('edit')}>{draft ? 'Edit' : 'Edit notes'}</Button>
          {v.status === 'published' && <Button small variant="ghost" onClick={() => setMode('withdraw')}>Withdraw</Button>}
          {draft && <Button small variant="ghost" onClick={() => setMode('delete')}>Delete draft</Button>}
        </div>
      )}
    </li>
  );
}

/** Release management for one listing. Everything here is re-checked by the server; the buttons only reflect what is allowed. */
export function AdminVersions({ product }: { product: { id: string } }) {
  const list = useAsync(() => api<{ versions: AdminVersion[]; limits: { maxMb: number } }>(`/admin/marketplace/products/${product.id}/versions`), product.id);
  const [adding, setAdding] = useState(false);
  const [feedback, setFeedback] = useState('');
  if (list.status === 'loading') return <Card title="Versions"><Spinner label="Loading versions" /></Card>;
  if (list.status === 'error') return <Card title="Versions"><ErrorState message={list.error.message} onRetry={list.reload} /></Card>;
  const { versions, limits } = list.data;
  return (
    <Card title={`Versions (${versions.length})`}>
      <div className="stack">
        <p className="muted small">Each release has its own notes and protected files. Buyers see published releases; the newest is the current one, and the listing&apos;s version follows it.</p>
        {feedback && <Alert kind="success">{feedback}</Alert>}
        {versions.length === 0 && !adding && <p className="muted">No versions yet.</p>}
        <ul className="admin-market-list" aria-label="Versions">
          {versions.map((v) => <VersionCard key={v.id} v={v} productId={product.id} maxMb={limits.maxMb} onChanged={(t) => { setFeedback(t ?? ''); list.reload(); }} />)}
        </ul>
        {adding
          ? <VersionForm submitLabel="Create draft" onCancel={() => setAdding(false)} onSubmit={async (f) => { await api(`/admin/marketplace/products/${product.id}/versions`, { method: 'POST', body: f }); setAdding(false); setFeedback('Draft created. Add a file, then publish it.'); list.reload(); }} />
          : <div><Button variant="secondary" onClick={() => { setFeedback(''); setAdding(true); }}>Add a version</Button></div>}
      </div>
    </Card>
  );
}
