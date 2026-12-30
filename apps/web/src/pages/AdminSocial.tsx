import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { PLATFORMS, type SocialLink } from '../lib/social';
import { Alert, Button, Spinner } from '../components/ui';
import { ErrorState } from '../components/ui/states';

function Row({ platform, saved }: { platform: (typeof PLATFORMS)[number]; saved?: SocialLink | undefined }) {
  const [form, setForm] = useState({ url: saved?.url ?? '', handle: saved?.handle ?? '', description: saved?.description ?? '' });
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setNote(undefined);
    try {
      await api(`/admin/social-links/${platform.id}`, { method: 'PUT', body: form });
      setNote({ ok: true, text: form.url.trim() ? 'Saved. It now shows on the website.' : 'Removed from the website.' });
    } catch (err) {
      const details = err instanceof ApiError ? err.details?.url : undefined;
      setNote({ ok: false, text: details ?? (err as Error).message });
    } finally { setBusy(false); }
  };
  return (
    <form className="card stack" onSubmit={save} noValidate aria-label={platform.name}>
      <h2>{platform.name}</h2>
      <label className="field">Account link<input className="input" type="url" maxLength={300} placeholder={platform.example} value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} /></label>
      <label className="field">Account name (optional)<input className="input" maxLength={60} placeholder="@yourname" value={form.handle} onChange={(e) => setForm({ ...form, handle: e.target.value })} /></label>
      <label className="field">Short description (optional)<input className="input" maxLength={120} placeholder={platform.about} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
      <div className="row"><Button type="submit" small loading={busy}>Save {platform.name}</Button></div>
      {note && <Alert kind={note.ok ? 'success' : 'error'}>{note.text}</Alert>}
    </form>
  );
}

export default function AdminSocial() {
  const list = useAsync(() => api<{ links: SocialLink[] }>('/admin/social-links'));
  return (
    <div className="stack">
      <div className="page-head"><h1>Social accounts</h1><p className="muted">Add the official 4HUB accounts. They appear on the homepage and in the footer. Clear a link and save to remove it.</p></div>
      {list.status === 'loading' && <Spinner />}
      {list.status === 'error' && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {list.status === 'ready' && <div className="grid grid-2">{PLATFORMS.map((p) => <Row key={p.id} platform={p} saved={(list.data.links ?? []).find((l) => l.platform === p.id)} />)}</div>}
    </div>
  );
}
