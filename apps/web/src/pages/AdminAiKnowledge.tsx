import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Button, Card, Spinner } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';

interface Doc { id: string; title: string; body: string; category: 'golden_bull' | 'education'; access: 'free' | 'premium'; status: 'draft' | 'published' }
const EMPTY: Omit<Doc, 'id'> = { title: '', body: '', category: 'golden_bull', access: 'premium', status: 'draft' };

/** The approved material 4HUB AI answers from. Only published documents are used, and premium ones only for premium members. */
export default function AdminAiKnowledge() {
  const list = useAsync(() => api<{ documents: Doc[] }>('/admin/ai/knowledge'));
  const [id, setId] = useState<string>();
  const [form, setForm] = useState(EMPTY);
  const [confirm, setConfirm] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(undefined); setNotice(undefined);
    try { await fn(); setNotice(done); setId(undefined); setForm(EMPTY); setConfirm(undefined); list.reload(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(() => api(id ? `/admin/ai/knowledge/${id}` : '/admin/ai/knowledge', { method: id ? 'PATCH' : 'POST', body: form }), 'Document saved.');
  };

  return (
    <div className="stack">
      <div className="page-head"><h1>AI knowledge</h1><p className="muted">Add the Golden Bull Strategy and other approved lessons. 4HUB AI explains strategy rules only from what is published here.</p></div>
      {notice && <Alert kind="success">{notice}</Alert>}
      {error && <Alert>{error}</Alert>}
      <form className="card stack" onSubmit={save} noValidate>
        <label className="field">Title<input className="input" maxLength={150} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
        <label className="field">Content<textarea className="input" rows={10} maxLength={60000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /><span className="field-hint">Plain text. Separate sections with a blank line; start headings with #.</span></label>
        <div className="row">
          <label className="field">Type<select className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as Doc['category'] })}><option value="golden_bull">Golden Bull Strategy</option><option value="education">Trading education</option></select></label>
          <label className="field">Who may use it<select className="input" value={form.access} onChange={(e) => setForm({ ...form, access: e.target.value as Doc['access'] })}><option value="premium">Premium members</option><option value="free">All members</option></select></label>
          <label className="field">Status<select className="input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Doc['status'] })}><option value="draft">Draft</option><option value="published">Published</option></select></label>
        </div>
        <div className="row"><Button type="submit" loading={busy}>Save document</Button>{id && <Button type="button" variant="ghost" onClick={() => { setId(undefined); setForm(EMPTY); }}>Cancel editing</Button>}</div>
      </form>
      {list.status === 'loading' && <Spinner />}
      {list.status === 'error' && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {list.status === 'ready' && (list.data.documents.length === 0
        ? <EmptyState title="No documents yet" message="Until you add Golden Bull material, 4HUB AI tells members it cannot explain the strategy." />
        : list.data.documents.map((d) => (
          <Card key={d.id} title={d.title}>
            <p className="row small"><Badge>{d.category === 'golden_bull' ? 'Golden Bull' : 'Education'}</Badge><Badge>{d.access}</Badge><Badge accent={d.status === 'published'}>{d.status}</Badge></p>
            <div className="row">
              <Button small variant="secondary" onClick={() => { setId(d.id); setForm({ title: d.title, body: d.body, category: d.category, access: d.access, status: d.status }); window.scrollTo?.(0, 0); }}>Edit</Button>
              {confirm === d.id
                ? <Button small variant="ghost" onClick={() => void run(() => api(`/admin/ai/knowledge/${d.id}`, { method: 'DELETE' }), 'Document deleted.')}>Confirm delete</Button>
                : <Button small variant="ghost" onClick={() => setConfirm(d.id)}>Delete</Button>}
            </div>
          </Card>
        )))}
    </div>
  );
}
