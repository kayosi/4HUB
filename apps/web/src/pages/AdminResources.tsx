import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Button, Spinner } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';
import { ConfirmPanel } from '../components/admin/parts';
import { fmtDateTime } from '../lib/admin';
import { thumbnailUrl, youtubeIdFrom } from '../lib/youtube';
import { INTEREST_LABEL, LEVEL_LABEL, type AdminCourse, type AdminResource, type TrainingRequest, type TrainingStatus } from '../lib/resources';

type Tab = 'videos' | 'courses' | 'training';
type Note = { kind: 'success' | 'error'; text: string };
const BLANK = { title: '', url: '', description: '', status: 'published', sortOrder: '0', courseId: '' };

function VideosPanel() {
  const list = useAsync(() => api<{ resources: AdminResource[] }>('/admin/resources'));
  const [form, setForm] = useState(BLANK);
  const [editing, setEditing] = useState<AdminResource>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [note, setNote] = useState<Note>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<AdminResource>();
  const courses = useAsync(() => api<{ courses: AdminCourse[] }>('/admin/courses'));
  const courseList = courses.status === 'ready' ? courses.data.courses ?? [] : [];
  const set = (k: keyof typeof BLANK) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const previewId = youtubeIdFrom(form.url); // a live preview before anything is saved

  const reset = () => { setForm(BLANK); setEditing(undefined); setFieldErrors({}); };
  const fail = (err: unknown, fallback: string) => {
    if (err instanceof ApiError && err.details) setFieldErrors(err.details);
    setNote({ kind: 'error', text: err instanceof ApiError ? err.message : fallback });
  };
  const save = async (e: FormEvent) => {
    e.preventDefault(); setNote(undefined); setFieldErrors({});
    const local: Record<string, string> = {};
    if (form.title.trim().length < 3) local.title = 'Give the video a title of at least 3 characters';
    if (!previewId) local.url = 'Paste the link to a single YouTube video (youtube.com/watch?v=… or youtu.be/…)';
    if (Object.keys(local).length) return setFieldErrors(local);
    setBusy(true);
    try {
      const body = { title: form.title.trim(), url: form.url.trim(), description: form.description.trim(), status: form.status, sortOrder: Number(form.sortOrder) || 0, courseId: form.courseId || null };
      if (editing) await api(`/admin/resources/${editing.id}`, { method: 'PATCH', body });
      else await api('/admin/resources', { method: 'POST', body });
      setNote({ kind: 'success', text: editing ? 'Video updated.' : form.status === 'published' ? 'Video added. It is now on the public Resources page.' : 'Draft saved. Visitors cannot see it yet.' });
      reset(); list.reload();
    } catch (err) { fail(err, 'Could not save the video'); } finally { setBusy(false); }
  };
  const edit = (r: AdminResource) => {
    setEditing(r); setNote(undefined); setFieldErrors({});
    setForm({ title: r.title, url: `https://www.youtube.com/watch?v=${r.youtubeId}`, description: r.description ?? '', status: r.status, sortOrder: String(r.sortOrder), courseId: r.courseId ?? '' });
    document.getElementById('res-title')?.focus();
  };
  const toggle = async (r: AdminResource) => {
    setNote(undefined);
    try { await api(`/admin/resources/${r.id}`, { method: 'PATCH', body: { status: r.status === 'published' ? 'draft' : 'published' } }); list.reload(); }
    catch (err) { fail(err, 'Could not change the video'); }
  };
  const remove = async () => {
    if (!removing) return;
    try { await api(`/admin/resources/${removing.id}`, { method: 'DELETE' }); setNote({ kind: 'success', text: 'Video deleted.' }); setRemoving(undefined); if (editing?.id === removing.id) reset(); list.reload(); }
    catch (err) { setRemoving(undefined); fail(err, 'Could not delete the video'); }
  };

  return (
    <div className="stack">
      {note && <Alert kind={note.kind}>{note.text}</Alert>}
      <form className="card stack" onSubmit={save} noValidate aria-label={editing ? 'Edit video' : 'Add a video'}>
        <h2>{editing ? 'Edit video' : 'Add a video'}</h2>
        <div className="field">
          <label htmlFor="res-title">Title</label>
          <input id="res-title" className="input" maxLength={120} value={form.title} onChange={set('title')} aria-invalid={fieldErrors.title ? true : undefined} />
          {fieldErrors.title && <span className="field-error" role="alert">{fieldErrors.title}</span>}
        </div>
        <div className="field">
          <label htmlFor="res-url">YouTube link</label>
          <input id="res-url" className="input" inputMode="url" placeholder="https://www.youtube.com/watch?v=…" value={form.url} onChange={set('url')} aria-invalid={fieldErrors.url ? true : undefined} aria-describedby="res-preview" />
          {fieldErrors.url && <span className="field-error" role="alert">{fieldErrors.url}</span>}
        </div>
        <div id="res-preview" className="video-preview" aria-live="polite">
          {previewId
            ? <><img src={thumbnailUrl(previewId)} alt="Preview of the video you pasted" width={240} height={180} /><span className="muted small">This is what visitors will see.</span></>
            : <span className="muted small">{form.url.trim() ? 'This does not look like a YouTube video link.' : 'Paste a link to see the preview.'}</span>}
        </div>
        <div className="field">
          <label htmlFor="res-desc">Description (optional)</label>
          <textarea id="res-desc" className="input" rows={3} maxLength={500} value={form.description} onChange={set('description')} />
          {fieldErrors.description && <span className="field-error" role="alert">{fieldErrors.description}</span>}
        </div>
        <div className="field">
          <label htmlFor="res-course">Course</label>
          <select id="res-course" className="input" value={form.courseId} onChange={set('courseId')}>
            <option value="">Not in a course</option>
            {courseList.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </div>
        <div className="grid grid-2">
          <div className="field">
            <label htmlFor="res-status">Visibility</label>
            <select id="res-status" className="input" value={form.status} onChange={set('status')}>
              <option value="published">Published: visible to everyone</option>
              <option value="draft">Draft: hidden from visitors</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="res-order">Order (lowest first)</label>
            <input id="res-order" className="input" type="number" min={0} max={9999} value={form.sortOrder} onChange={set('sortOrder')} />
            {fieldErrors.sortOrder && <span className="field-error" role="alert">{fieldErrors.sortOrder}</span>}
          </div>
        </div>
        <div className="row">
          <Button type="submit" loading={busy}>{editing ? 'Save changes' : 'Add video'}</Button>
          {editing && <Button type="button" variant="secondary" onClick={reset}>Cancel</Button>}
        </div>
      </form>

      {removing && <ConfirmPanel title="Delete this video?" message={`“${removing.title}” will disappear from the Resources page. The video on YouTube is not affected.`} confirmLabel="Delete video" onConfirm={remove} onCancel={() => setRemoving(undefined)} />}

      <h2>Videos</h2>
      {list.status === 'loading' && <Spinner />}
      {list.status === 'error' && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {list.status === 'ready' && (list.data.resources.length === 0 ? <EmptyState title="No videos yet" message="Add the first one above." /> : (
        <ul className="plain-list">
          {list.data.resources.map((r) => (
            <li key={r.id} className="card video-row">
              <img src={thumbnailUrl(r.youtubeId)} alt="" width={120} height={90} loading="lazy" />
              <div className="video-row-main">
                <strong>{r.title}</strong>{' '}
                <Badge accent={r.status === 'published'}>{r.status === 'published' ? 'Published' : 'Draft'}</Badge>
                <div className="muted small">{courseList.find((c) => c.id === r.courseId)?.title ?? 'No course'} · Order {r.sortOrder} · added {fmtDateTime(r.createdAt)}</div>
              </div>
              <div className="row">
                <Button small variant="secondary" onClick={() => edit(r)} aria-label={`Edit ${r.title}`}>Edit</Button>
                <Button small variant="secondary" onClick={() => toggle(r)} aria-label={`${r.status === 'published' ? 'Hide' : 'Publish'} ${r.title}`}>{r.status === 'published' ? 'Hide' : 'Publish'}</Button>
                <Button small variant="secondary" onClick={() => setRemoving(r)} aria-label={`Delete ${r.title}`}>Delete</Button>
              </div>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

const BLANK_COURSE = { title: '', description: '', level: 'beginner', status: 'published', sortOrder: '0' };

function CoursesPanel() {
  const list = useAsync(() => api<{ courses: AdminCourse[] }>('/admin/courses'));
  const [form, setForm] = useState(BLANK_COURSE);
  const [editing, setEditing] = useState<string>();
  const [removing, setRemoving] = useState<AdminCourse>();
  const [note, setNote] = useState<Note>();
  const set = (k: keyof typeof BLANK_COURSE) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setNote(undefined);
    try { await fn(); setNote({ kind: 'success', text: done }); setForm(BLANK_COURSE); setEditing(undefined); setRemoving(undefined); list.reload(); }
    catch (err) { setRemoving(undefined); setNote({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not save the course' }); }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(() => api(editing ? `/admin/courses/${editing}` : '/admin/courses', { method: editing ? 'PATCH' : 'POST', body: { ...form, sortOrder: Number(form.sortOrder) || 0 } }), 'Course saved.');
  };
  return (
    <div className="stack">
      {note && <Alert kind={note.kind}>{note.text}</Alert>}
      <form className="card stack" onSubmit={save} noValidate aria-label={editing ? 'Edit course' : 'Add a course'}>
        <h2>{editing ? 'Edit course' : 'Add a course'}</h2>
        <label className="field">Course title<input className="input" maxLength={100} value={form.title} onChange={set('title')} /></label>
        <label className="field">About this course (optional)<textarea className="input" rows={2} maxLength={500} value={form.description} onChange={set('description')} /></label>
        <div className="row">
          <label className="field">Level<select className="input" value={form.level} onChange={set('level')}>{Object.entries(LEVEL_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="field">Visibility<select className="input" value={form.status} onChange={set('status')}><option value="published">Published</option><option value="draft">Draft</option></select></label>
          <label className="field">Order (lowest first)<input className="input" type="number" min={0} max={9999} value={form.sortOrder} onChange={set('sortOrder')} /></label>
        </div>
        <div className="row"><Button type="submit">Save course</Button>{editing && <Button type="button" variant="secondary" onClick={() => { setEditing(undefined); setForm(BLANK_COURSE); }}>Cancel</Button>}</div>
      </form>
      {removing && <ConfirmPanel title="Delete this course?" message={`“${removing.title}” will be removed. Its videos stay on the Resources page.`} confirmLabel="Delete course" onConfirm={() => run(() => api(`/admin/courses/${removing.id}`, { method: 'DELETE' }), 'Course deleted.')} onCancel={() => setRemoving(undefined)} />}
      {list.status === 'loading' && <Spinner />}
      {list.status === 'error' && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {list.status === 'ready' && <ul className="plain-list">{(list.data.courses ?? []).map((c) => (
        <li key={c.id} className="card row row-between">
          <span><strong>{c.title}</strong> <Badge accent={c.status === 'published'}>{c.status === 'published' ? 'Published' : 'Draft'}</Badge> <span className="muted small">{LEVEL_LABEL[c.level]}</span></span>
          <span className="row">
            <Button small variant="secondary" aria-label={`Edit ${c.title}`} onClick={() => { setEditing(c.id); setForm({ title: c.title, description: c.description ?? '', level: c.level, status: c.status, sortOrder: String(c.sortOrder) }); }}>Edit</Button>
            <Button small variant="secondary" aria-label={`Delete ${c.title}`} onClick={() => setRemoving(c)}>Delete</Button>
          </span>
        </li>
      ))}</ul>}
    </div>
  );
}

const STATUS_LABEL: Record<TrainingStatus, string> = { new: 'New', contacted: 'Contacted', closed: 'Closed' };

function TrainingPanel() {
  const [filter, setFilter] = useState<'' | TrainingStatus>('');
  const list = useAsync(() => api<{ requests: TrainingRequest[]; total: number; newCount: number }>(`/admin/training-requests${filter ? `?status=${filter}` : ''}`), filter);
  const [note, setNote] = useState<Note>();
  const change = async (r: TrainingRequest, status: TrainingStatus) => {
    setNote(undefined);
    try { await api(`/admin/training-requests/${r.id}`, { method: 'PATCH', body: { status } }); list.reload(); }
    catch (err) { setNote({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not update the request' }); }
  };
  return (
    <div className="stack">
      {note && <Alert kind={note.kind}>{note.text}</Alert>}
      <div className="row">
        <div className="field">
          <label htmlFor="tr-filter">Show</label>
          <select id="tr-filter" className="input" value={filter} onChange={(e) => setFilter(e.target.value as '' | TrainingStatus)}>
            <option value="">All requests</option><option value="new">New</option><option value="contacted">Contacted</option><option value="closed">Closed</option>
          </select>
        </div>
        {list.status === 'ready' && <p className="muted" role="status">{list.data.newCount} waiting for a reply · {list.data.total} shown</p>}
      </div>
      {list.status === 'loading' && <Spinner />}
      {list.status === 'error' && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {list.status === 'ready' && (list.data.requests.length === 0 ? <EmptyState title="No requests" message="Requests from the Resources page appear here." /> : (
        <ul className="plain-list">
          {list.data.requests.map((r) => (
            <li key={r.id} className="card stack">
              <div className="row">
                <strong>{r.name}</strong>
                <Badge accent={r.status === 'new'}>{STATUS_LABEL[r.status]}</Badge>
                <Badge>{LEVEL_LABEL[r.level] ?? r.level}</Badge>
                <Badge>{INTEREST_LABEL[r.interest] ?? r.interest}</Badge>
                {r.isMember && <Badge>Member</Badge>}
              </div>
              <div className="small"><a href={`mailto:${r.email}`}>{r.email}</a>{r.phone && <> · <a href={`tel:${r.phone.replace(/[^0-9+]/g, '')}`}>{r.phone}</a></>}</div>
              {r.message && <p className="small training-message">{r.message}</p>}
              <div className="row">
                <span className="muted small">{fmtDateTime(r.createdAt)}</span>
                <label className="small row" htmlFor={`st-${r.id}`}>Status
                  <select id={`st-${r.id}`} className="input" value={r.status} onChange={(e) => change(r, e.target.value as TrainingStatus)}>
                    <option value="new">New</option><option value="contacted">Contacted</option><option value="closed">Closed</option>
                  </select>
                </label>
              </div>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

export default function AdminResources() {
  const [tab, setTab] = useState<Tab>('videos');
  const TABS: Array<[Tab, string]> = [['videos', 'Videos'], ['courses', 'Courses'], ['training', 'Training requests']];
  return (
    <div className="stack">
      <div className="page-head"><h1>Resources</h1><p className="muted">Manage the videos on the public Resources page, and read requests from people who want training.</p></div>
      <div className="tabs-row" role="tablist" aria-label="Resources sections">
        {TABS.map(([k, label]) => <button key={k} role="tab" id={`rtab-${k}`} aria-selected={tab === k} aria-controls="resources-panel" onClick={() => setTab(k)}>{label}</button>)}
      </div>
      <div role="tabpanel" id="resources-panel" aria-labelledby={`rtab-${tab}`}>{tab === 'videos' ? <VideosPanel /> : tab === 'courses' ? <CoursesPanel /> : <TrainingPanel />}</div>
    </div>
  );
}
