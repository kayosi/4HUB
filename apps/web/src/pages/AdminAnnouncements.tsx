import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Button, Spinner } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';
import { ConfirmPanel } from '../components/admin/parts';
import { fmtDateTime } from '../lib/admin';

interface Announcement { id: string; title: string; body: string; important: boolean; recipients: number; createdAt: string }

export default function AdminAnnouncements() {
  const list = useAsync(() => api<{ announcements: Announcement[] }>('/admin/announcements'));
  const [draft, setDraft] = useState<{ title: string; body: string; important: boolean; clientId: string }>();
  const [form, setForm] = useState({ title: '', body: '', important: false });
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string }>();
  const review = (e: FormEvent) => {
    e.preventDefault(); setMsg(undefined);
    if (form.title.trim().length < 3 || form.body.trim().length < 1) return setMsg({ kind: 'error', text: 'Add a title (3+ characters) and a message.' });
    setDraft({ ...form, title: form.title.trim(), body: form.body.trim(), clientId: crypto.randomUUID() });
  };
  const send = async () => {
    if (!draft) return;
    try {
      const r = await api<{ recipients: number }>('/admin/announcements', { method: 'POST', body: draft });
      setMsg({ kind: 'success', text: `Announcement sent to ${r.recipients} ${r.recipients === 1 ? 'member' : 'members'}.` }); setDraft(undefined); setForm({ title: '', body: '', important: false }); list.reload();
    } catch (err) { setDraft(undefined); setMsg({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not send the announcement' }); }
  };
  return (
    <div className="stack">
      <div className="page-head"><h1>Announcements</h1><p className="muted">Platform notices appear in members’ notification centre. Members who opted out of announcements only receive important ones.</p></div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <form className="card stack" onSubmit={review} aria-label="New announcement">
        <div className="field"><label htmlFor="ann-title">Title</label><input id="ann-title" className="input" maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
        <div className="field"><label htmlFor="ann-body">Message</label><textarea id="ann-body" className="input" rows={4} maxLength={1000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></div>
        <label className="row small"><input type="checkbox" checked={form.important} onChange={(e) => setForm({ ...form, important: e.target.checked })} /> Mark as important</label>
        <div><Button type="submit">Review announcement</Button></div>
      </form>
      {draft && <ConfirmPanel title="Send this announcement?" message={`“${draft.title}” will be delivered to members now. This cannot be undone.`} confirmLabel="Send announcement" onConfirm={send} onCancel={() => setDraft(undefined)} />}
      <h2>Recent announcements</h2>
      {list.status === 'loading' && <Spinner />}
      {list.status === 'error' && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {list.status === 'ready' && (list.data.announcements.length === 0 ? <EmptyState title="No announcements yet" /> : (
        <ul className="plain-list">{list.data.announcements.map((a) => (
          <li key={a.id} className="card"><strong>{a.title}</strong> {a.important && <Badge accent>Important</Badge>}<p className="small">{a.body}</p><span className="muted small">{fmtDateTime(a.createdAt)} · {a.recipients} recipients</span></li>))}</ul>))}
    </div>
  );
}
