import { useMeta } from '../lib/useMeta';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, Field, Spinner } from '../components/ui';
import { EmptyState, ErrorState } from '../components/ui/states';
import { embedUrl, isVideoId, thumbnailUrl, watchUrl } from '../lib/youtube';
import { INTEREST_OPTIONS, LEVEL_LABEL, LEVEL_OPTIONS, type Course, type Resource } from '../lib/resources';

/** A preview picture that becomes the YouTube player only when pressed, so the page loads no player (and no tracking) until someone asks for one. */
function VideoCard({ video }: { video: Resource }) {
  const [playing, setPlaying] = useState(false);
  const [pictureFailed, setPictureFailed] = useState(false); // a deleted or private video has no preview: show the plain play button, not a broken-image icon
  const id = video.youtubeId;
  const valid = isVideoId(id); // addresses are built here from the id, never taken from the server's text
  return (
    <article className="card video-card">
      <div className="video-media">
        {valid && playing && (
          <iframe
            src={`${embedUrl(id)}?autoplay=1&rel=0`} title={video.title} allowFullScreen
            allow="accelerometer; autoplay; encrypted-media; picture-in-picture; fullscreen"
            referrerPolicy="strict-origin-when-cross-origin" // YouTube refuses to play without knowing which site embeds it
          />
        )}
        {valid && !playing && (
          <>
            {!pictureFailed && <img src={thumbnailUrl(id)} alt="" loading="lazy" width={480} height={360} onError={() => setPictureFailed(true)} />}
            <button type="button" className="video-play" aria-label={`Play video: ${video.title}`} onClick={() => setPlaying(true)} />
          </>
        )}
      </div>
      <div className="video-body">
        <h3>{video.title}</h3>
        {video.description && <p className="muted small">{video.description}</p>}
        {valid && <a className="small" href={watchUrl(id)} target="_blank" rel="noopener noreferrer">Watch on YouTube<span className="sr-only"> (opens in a new tab)</span></a>}
      </div>
    </article>
  );
}

type Fields = 'name' | 'email' | 'phone' | 'level' | 'interest' | 'message';

function TrainingForm() {
  const { user } = useAuth();
  const [v, setV] = useState({ name: user?.displayName ?? '', email: user?.email ?? '', phone: '', level: 'beginner', interest: 'both', message: '', website: '' });
  const [errors, setErrors] = useState<Partial<Record<Fields, string>>>({});
  const [problem, setProblem] = useState<string>();
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setProblem(undefined);
    const local: Partial<Record<Fields, string>> = {};
    if (v.name.trim().length < 2) local.name = 'Enter your name';
    if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) local.email = 'Enter a valid email address';
    setErrors(local);
    if (Object.keys(local).length) return;
    setState('sending');
    try {
      await api('/training-requests', { method: 'POST', body: { name: v.name, email: v.email, phone: v.phone, level: v.level, interest: v.interest, message: v.message || undefined, website: v.website || undefined } });
      setState('sent');
    } catch (err) {
      setState('idle');
      if (err instanceof ApiError && err.status === 429) return setProblem('You have sent several requests already. Please try again later.');
      if (err instanceof ApiError && err.details) { setErrors(err.details as Partial<Record<Fields, string>>); return; }
      setProblem(err instanceof ApiError ? err.message : 'We could not send your request. Please try again.');
    }
  };

  if (state === 'sent')
    return (
      <section className="card stack" aria-labelledby="train-title">
        <h2 id="train-title">Thank you, we have your request</h2>
        <Alert kind="success">Our team will contact you at {v.email.trim()}. You do not need to do anything else.</Alert>
        <div><Button variant="secondary" onClick={() => { setState('idle'); setV((p) => ({ ...p, message: '', phone: '' })); }}>Send another request</Button></div>
      </section>
    );

  return (
    <section className="card" aria-labelledby="train-title">
      <h2 id="train-title">Want to be trained how to trade?</h2>
      <p className="muted">Tell us your level and what you need, more learning resources or a personal instructor, and our team will get back to you. You do not need an account.</p>
      <form className="stack training-form" onSubmit={submit} noValidate aria-label="Training request">
        {problem && <Alert>{problem}</Alert>}
        <div className="grid grid-2">
          <Field label="Your name" name="name" autoComplete="name" value={v.name} onChange={set('name')} error={errors.name} required />
          <Field label="Email address" name="email" type="email" autoComplete="email" value={v.email} onChange={set('email')} error={errors.email} required />
        </div>
        <Field label="Phone or WhatsApp (optional)" name="phone" type="tel" autoComplete="tel" value={v.phone} onChange={set('phone')} error={errors.phone} hint="Only if you prefer a call or message." />
        <div className="grid grid-2">
          <div className="field">
            <label htmlFor="tr-level">Your trading experience</label>
            <select id="tr-level" className="input" value={v.level} onChange={set('level')}>{LEVEL_OPTIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
            {errors.level && <span className="field-error" role="alert">{errors.level}</span>}
          </div>
          <div className="field">
            <label htmlFor="tr-interest">I am interested in</label>
            <select id="tr-interest" className="input" value={v.interest} onChange={set('interest')}>{INTEREST_OPTIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
            {errors.interest && <span className="field-error" role="alert">{errors.interest}</span>}
          </div>
        </div>
        <div className="field">
          <label htmlFor="tr-message">Anything we should know? (optional)</label>
          <textarea id="tr-message" className="input" rows={4} maxLength={1000} value={v.message} onChange={set('message')} aria-invalid={errors.message ? true : undefined} />
          {errors.message && <span className="field-error" role="alert">{errors.message}</span>}
        </div>
        {/* A field only a script fills in. Hidden from people and from screen readers; the server discards anything that arrives with it filled. */}
        <div className="hp-field" aria-hidden="true">
          <label htmlFor="tr-website">Leave this field empty</label>
          <input id="tr-website" name="website" tabIndex={-1} autoComplete="off" value={v.website} onChange={set('website')} />
        </div>
        <p className="muted small">We use your details only to reply to this request.</p>
        <div><Button type="submit" loading={state === 'sending'}>Send my request</Button></div>
      </form>
    </section>
  );
}

/** Videos under their course, in course order; anything not in a course comes last. */
function CourseList({ courses, videos }: { courses: Course[]; videos: Resource[] }) {
  const loose = videos.filter((v) => !courses.some((c) => c.id === v.courseId));
  return (
    <>
      {courses.map((c) => {
        const lessons = videos.filter((v) => v.courseId === c.id);
        return (
          <section key={c.id} aria-label={`Course: ${c.title}`}>
            <div className="course-head"><h2>{c.title}</h2><span className="muted small">{LEVEL_LABEL[c.level] ?? c.level} · {lessons.length} {lessons.length === 1 ? 'lesson' : 'lessons'}</span></div>
            {c.description && <p className="muted">{c.description}</p>}
            <div className="video-grid">{lessons.map((r) => <VideoCard key={r.id} video={r} />)}</div>
          </section>
        );
      })}
      {loose.length > 0 && (
        <section aria-label={courses.length ? 'More videos' : 'Videos'}>
          {courses.length > 0 && <h2>More videos</h2>}
          <div className="video-grid">{loose.map((r) => <VideoCard key={r.id} video={r} />)}</div>
        </section>
      )}
    </>
  );
}

export default function Resources() {
  useMeta('Courses and resources', 'Video lessons and courses for traders, and a way to ask for training.');
  const list = useAsync(() => api<{ resources: Resource[]; courses?: Course[] }>('/resources'));
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState('');
  const courses = (list.status === 'ready' && list.data.courses) || [];
  const needle = query.trim().toLowerCase();
  const videos = list.status === 'ready' ? list.data.resources.filter((v) => (!topic || v.courseId === topic) && `${v.title} ${v.description ?? ''}`.toLowerCase().includes(needle)) : [];
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Resources</h1>
        <p className="muted">Free video lessons to help you learn how to trade. No account needed. Press play to watch here, or open a video on YouTube.</p>
      </div>
      {list.status === 'loading' && <Spinner label="Loading videos" />}
      {list.status === 'error' && <ErrorState message={`We could not load the videos. ${list.error.message}`} onRetry={list.reload} />}
      {list.status === 'ready' && (list.data.resources.length === 0
        ? <EmptyState title="Videos are coming soon" message="New lessons will appear here. You can still ask about training below." />
        : (
          <>
            <div className="grid grid-2">
              <Field label="Search videos" name="search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
              <div className="field">
                <label htmlFor="res-topic">Topic</label>
                <select id="res-topic" className="input" value={topic} onChange={(e) => setTopic(e.target.value)}>
                  <option value="">All topics</option>
                  {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </div>
            </div>
            {videos.length === 0 ? <p className="muted" role="status">No videos match. Try another word or topic.</p> : <CourseList courses={courses} videos={videos} />}
          </>
        ))}
      <p className="muted small">Educational content only, not financial advice. Trading carries a risk of loss, and past results do not guarantee future results.</p>
      <TrainingForm />
    </div>
  );
}
