import { useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { money, STATE_LABEL, when } from '../lib/academy';
import { Alert, Button, Field, Spinner } from '../components/ui';
import { ErrorState } from '../components/ui/states';

const explain = (e: unknown) => (e instanceof ApiError && e.details ? `${e.message}: ${Object.entries(e.details).map(([k, v]) => `${k} ${v}`).join('; ')}` : (e as Error).message);
function useSave(after: () => void) {
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const save = (p: Promise<unknown>) => { setMessage(undefined); return p.then(() => { setMessage({ ok: true, text: 'Saved.' }); after(); }, (e: unknown) => setMessage({ ok: false, text: explain(e) })); };
  return { save, note: message && <Alert kind={message.ok ? 'success' : 'error'}>{message.text}</Alert> };
}
const Select = ({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) => (
  <label className="field">{label}<select className="input" value={value} onChange={(e) => onChange(e.target.value)}>{children}</select></label>
);
const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="choice"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}</label>
);
const Area = ({ label, value, onChange, rows = 4 }: { label: string; value: string; onChange: (v: string) => void; rows?: number }) => (
  <label className="field">{label}<textarea className="input" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} /></label>
);

// ------------------------------------------------------------------------------------------------------ questions
interface Q { type: string; prompt: string; explanation: string; topic: string; points: number; partialCredit: boolean; options: { text: string; correct?: boolean; match?: string }[]; accepted: string[] }
interface Settings { passMark: number | ''; maxAttempts: number | null; retryWaitMinutes: number; shuffleQuestions: boolean; shuffleOptions: boolean; review: string; durationMinutes: number | null; questionCount: number | null }
interface Saved { lessonId: string | null; status: string; settings: Settings; questions: Q[] }

/** One line per option: "*right answer", "item = match", or an accepted short answer. */
const toLines = (q: Q) => (q.type === 'short' ? q.accepted : q.options.map((o) => (q.type === 'matching' ? `${o.text} = ${o.match}` : `${o.correct ? '*' : ''}${o.text}`))).join('\n');
function fromLines(type: string, lines: string): Pick<Q, 'options' | 'accepted'> {
  const list = lines.split('\n').map((l) => l.trim()).filter(Boolean);
  if (type === 'short') return { options: [], accepted: list };
  if (type === 'matching') return { accepted: [], options: list.map((l) => { const [text = '', ...rest] = l.split('='); return { text: text.trim(), match: rest.join('=').trim() }; }) };
  return { accepted: [], options: list.map((l) => (l.startsWith('*') ? { text: l.slice(1).trim(), correct: true } : { text: l })) };
}
type Draft = Omit<Q, 'options' | 'accepted'> & { lines: string };
const num = (v: string) => (v === '' ? null : Number(v));

function AssessmentEditor({ owner, saved, onSaved }: { owner: { lessonId?: string; courseId?: string }; saved: Saved | undefined; onSaved: () => void }) {
  const [s, setS] = useState<Settings>(saved?.settings ?? { passMark: '', maxAttempts: null, retryWaitMinutes: 0, shuffleQuestions: false, shuffleOptions: false, review: 'topics', durationMinutes: null, questionCount: null });
  const [status, setStatus] = useState(saved?.status ?? 'draft');
  const [qs, setQs] = useState<Draft[]>(saved?.questions.map((q) => ({ type: q.type, prompt: q.prompt, explanation: q.explanation, topic: q.topic, points: q.points, partialCredit: q.partialCredit, lines: toLines(q) })) ?? []);
  const { save, note } = useSave(onSaved);
  const set = (i: number, patch: Partial<Draft>) => setQs((p) => p.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(api('/admin/academy/assessments', { method: 'PUT', body: { ...owner, status, settings: s, questions: qs.map(({ lines, ...q }) => ({ ...q, ...fromLines(q.type, lines) })) } }));
  };
  return (
    <form className="stack" onSubmit={submit} aria-label="Assessment">
      <div className="grid grid-3">
        <Field label="Pass mark (%)" type="number" min={1} max={100} required value={s.passMark} onChange={(e) => setS({ ...s, passMark: e.target.value === '' ? '' : Number(e.target.value) })} />
        <Field label="Maximum attempts (blank = unlimited)" type="number" min={1} value={s.maxAttempts ?? ''} onChange={(e) => setS({ ...s, maxAttempts: num(e.target.value) })} />
        <Field label="Wait between attempts (minutes)" type="number" min={0} value={s.retryWaitMinutes} onChange={(e) => setS({ ...s, retryWaitMinutes: Number(e.target.value) })} />
        <Field label="Time limit (minutes, blank = none)" type="number" min={1} value={s.durationMinutes ?? ''} onChange={(e) => setS({ ...s, durationMinutes: num(e.target.value) })} />
        <Field label="Random questions per attempt (blank = all)" type="number" min={1} value={s.questionCount ?? ''} onChange={(e) => setS({ ...s, questionCount: num(e.target.value) })} />
        <Select label="After submitting, show" value={s.review} onChange={(v) => setS({ ...s, review: v })}><option value="score">Score only</option><option value="topics">Right or wrong and topics</option><option value="full">Correct answers and explanations</option></Select>
        <Select label="Assessment status" value={status} onChange={setStatus}><option value="draft">Draft</option><option value="published">Published</option></Select>
      </div>
      <Check label="Shuffle question order" checked={s.shuffleQuestions} onChange={(v) => setS({ ...s, shuffleQuestions: v })} />
      <Check label="Shuffle answer options" checked={s.shuffleOptions} onChange={(v) => setS({ ...s, shuffleOptions: v })} />
      {qs.map((q, i) => (
        <fieldset key={i} className="card stack question">
          <legend>Question {i + 1}</legend>
          <Select label="Type" value={q.type} onChange={(v) => set(i, { type: v, lines: v === 'truefalse' ? '*True\nFalse' : q.lines })}>
            <option value="single">Multiple choice</option><option value="multiple">Multiple select</option><option value="truefalse">True or false</option><option value="short">Short answer</option><option value="matching">Matching</option>
          </Select>
          <Area label="Question" rows={2} value={q.prompt} onChange={(v) => set(i, { prompt: v })} />
          <Area label={q.type === 'short' ? 'Accepted answers, one per line' : q.type === 'matching' ? 'Pairs, one per line: item = match' : 'Options, one per line; start correct ones with *'} value={q.lines} onChange={(v) => set(i, { lines: v })} />
          <Area label="Explanation" rows={2} value={q.explanation} onChange={(v) => set(i, { explanation: v })} />
          <div className="grid grid-2">
            <Field label="Topic" name={`topic-${i}`} value={q.topic} onChange={(e) => set(i, { topic: e.target.value })} />
            <Field label="Points" name={`points-${i}`} type="number" min={1} max={100} value={q.points} onChange={(e) => set(i, { points: Number(e.target.value) })} />
          </div>
          <Check label="Give partial credit" checked={q.partialCredit} onChange={(v) => set(i, { partialCredit: v })} />
          <div><Button small variant="secondary" type="button" onClick={() => setQs((p) => p.filter((_, j) => j !== i))}>Remove question</Button></div>
        </fieldset>
      ))}
      {note}
      <div className="row">
        <Button type="button" variant="secondary" onClick={() => setQs((p) => [...p, { type: 'single', prompt: '', explanation: '', topic: '', points: 1, partialCredit: false, lines: '' }])}>Add question</Button>
        <Button type="submit">Save assessment</Button>
      </div>
    </form>
  );
}

// -------------------------------------------------------------------------------------------------------- content
interface Course { id: string; title: string; description: string | null; level: string; status: string; sortOrder: number }
interface Lesson { id: string; moduleId: string; title: string; content: string; video: string | null; position: number; required: boolean; requiresAssessment: boolean; status: string }
interface Detail { modules: { id: string; title: string; position: number }[]; lessons: Lesson[]; assessments: Saved[] }

function CourseForm({ course, onSaved }: { course?: Course; onSaved: () => void }) {
  const [v, setV] = useState({ title: course?.title ?? '', description: course?.description ?? '', level: course?.level ?? 'beginner', status: course?.status ?? 'draft', sortOrder: course?.sortOrder ?? 0 });
  const { save, note } = useSave(onSaved);
  return (
    <form className="card stack" aria-label="Course" onSubmit={(e) => { e.preventDefault(); void save(api(course ? `/admin/academy/courses/${course.id}` : '/admin/academy/courses', { method: course ? 'PATCH' : 'POST', body: v })); }}>
      <Field label="Course title" name="title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} required />
      <Area label="Description" rows={2} value={v.description} onChange={(x) => setV({ ...v, description: x })} />
      <Select label="Status" value={v.status} onChange={(x) => setV({ ...v, status: x })}><option value="draft">Draft</option><option value="published">Published</option></Select>
      <Field label="Order (the first published course is the one students take)" name="sortOrder" type="number" min={0} value={v.sortOrder} onChange={(e) => setV({ ...v, sortOrder: Number(e.target.value) })} />
      {note}<div><Button type="submit">{course ? 'Save course' : 'Create course'}</Button></div>
    </form>
  );
}

function LessonEditor({ moduleId, lesson, assessment, count, onSaved }: { moduleId: string; lesson?: Lesson; assessment?: Saved; count: number; onSaved: () => void }) {
  const [v, setV] = useState({ title: lesson?.title ?? '', content: lesson?.content ?? '', video: lesson?.video ?? '', required: lesson?.required ?? true, requiresAssessment: lesson?.requiresAssessment ?? true, status: lesson?.status ?? 'draft' });
  const [preview, setPreview] = useState<{ lesson: { title: string; content: string }; questions: { id: string; prompt: string }[] }>();
  const { save, note } = useSave(onSaved);
  return (
    <div className="stack">
      <form className="stack" aria-label="Lesson" onSubmit={(e) => { e.preventDefault(); void save(api(lesson ? `/admin/academy/lessons/${lesson.id}` : '/admin/academy/lessons', { method: lesson ? 'PATCH' : 'POST', body: { ...v, moduleId, video: v.video || null, position: lesson?.position ?? count } })); }}>
        <Field label="Lesson title" name={`lesson-${lesson?.id ?? moduleId}`} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} required />
        <Field label="YouTube video link (optional)" name={`video-${lesson?.id ?? moduleId}`} value={v.video} onChange={(e) => setV({ ...v, video: e.target.value })} />
        <Area label="Written lesson, examples and demonstrations" rows={8} value={v.content} onChange={(x) => setV({ ...v, content: x })} />
        <Check label="Required for the Final Exam" checked={v.required} onChange={(x) => setV({ ...v, required: x })} />
        <Check label="Passed only by passing its quiz" checked={v.requiresAssessment} onChange={(x) => setV({ ...v, requiresAssessment: x })} />
        <Select label="Status" value={v.status} onChange={(x) => setV({ ...v, status: x })}><option value="draft">Draft</option><option value="published">Published</option></Select>
        {note}
        <div className="row"><Button type="submit">{lesson ? 'Save lesson' : 'Add lesson'}</Button>
          {lesson && <Button type="button" variant="secondary" onClick={() => api<NonNullable<typeof preview>>(`/admin/academy/lessons/${lesson.id}/preview`).then(setPreview)}>Preview as student</Button>}</div>
      </form>
      {preview && <div className="card"><h4>{preview.lesson.title}</h4><p className="lesson-text">{preview.lesson.content}</p><ol>{preview.questions.map((q) => <li key={q.id}>{q.prompt}</li>)}</ol></div>}
      {lesson && <details><summary>Quiz</summary><AssessmentEditor owner={{ lessonId: lesson.id }} saved={assessment} onSaved={onSaved} /></details>}
    </div>
  );
}

function CourseContent({ id }: { id: string }) {
  const [version, setVersion] = useState(0);
  const data = useAsync(() => api<Detail>(`/admin/academy/courses/${id}`), `${id}:${version}`);
  const [last, setLast] = useState<Detail>();
  if (data.status === 'ready' && data.data !== last) setLast(data.data);
  const [title, setTitle] = useState('');
  const reload = () => setVersion((v) => v + 1);
  const { save, note } = useSave(reload);
  if (data.status === 'error') return <ErrorState message={data.error.message} onRetry={data.reload} />;
  if (!last) return <Spinner />;
  const move = (kind: 'modules' | 'lessons', ids: string[], i: number) => { const next = [...ids]; [next[i - 1], next[i]] = [next[i]!, next[i - 1]!]; void save(api('/admin/academy/order', { method: 'PUT', body: { kind, ids: next } })); };
  return (
    <div className="stack">
      {note}
      {last.modules.map((m, mi) => {
        const lessons = last.lessons.filter((l) => l.moduleId === m.id);
        return (
          <section key={m.id} className="card stack" aria-label={m.title}>
            <div className="row"><h3>{m.title}</h3>{mi > 0 && <Button small variant="ghost" onClick={() => move('modules', last.modules.map((x) => x.id), mi)}>Move module up</Button>}</div>
            {lessons.map((l, i) => (
              <details key={l.id}>
                <summary>{l.title} ({l.status})</summary>
                {i > 0 && <Button small variant="ghost" onClick={() => move('lessons', lessons.map((x) => x.id), i)}>Move lesson up</Button>}
                <LessonEditor moduleId={m.id} lesson={l} assessment={last.assessments.find((a) => a.lessonId === l.id)} count={lessons.length} onSaved={reload} />
              </details>
            ))}
            <details><summary>Add a lesson</summary><LessonEditor key={lessons.length} moduleId={m.id} count={lessons.length} onSaved={reload} /></details>
          </section>
        );
      })}
      <form className="card stack" aria-label="Add module" onSubmit={(e) => { e.preventDefault(); void save(api('/admin/academy/modules', { method: 'POST', body: { courseId: id, title, position: last.modules.length } })).then(() => setTitle('')); }}>
        <Field label="New module title" name="module" value={title} onChange={(e) => setTitle(e.target.value)} required /><div><Button type="submit">Add module</Button></div>
      </form>
      <section className="card stack" aria-label="Final exam"><h3>Final Exam</h3><AssessmentEditor owner={{ courseId: id }} saved={last.assessments.find((a) => a.lessonId === null)} onSaved={reload} /></section>
    </div>
  );
}

function Content() {
  const [version, setVersion] = useState(0);
  const data = useAsync(() => api<{ courses: Course[] }>('/admin/academy/courses'), String(version));
  const [selected, setSelected] = useState('');
  if (data.status !== 'ready') return data.status === 'error' ? <ErrorState message={data.error.message} onRetry={data.reload} /> : <Spinner />;
  const course = data.data.courses.find((c) => c.id === selected);
  return (
    <div className="stack">
      <Select label="Course" value={selected} onChange={setSelected}><option value="">New course</option>{data.data.courses.map((c) => <option key={c.id} value={c.id}>{c.title} ({c.status})</option>)}</Select>
      <CourseForm key={selected} course={course} onSaved={() => setVersion((v) => v + 1)} />
      {course && <CourseContent key={course.id} id={course.id} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------- rules
interface Rules {
  currency: string; startingBalanceMinor: number; profitTargetBps: number; dailyLossBps: number; overallLossBps: number; riskPerTradeBps: number; stopRequired: boolean;
  stopGraceSeconds: number; minTradingDays: number; timezone: string; overallMode: string; maxSampleGapMinutes: number;
  retry: { enabled: boolean; maxAttempts: number | null; waitDays: number; newAccountRequired: boolean; examRetakeRequired: boolean };
}
function RulesForm({ initial }: { initial: Rules }) {
  const [r, setR] = useState(initial);
  const { save, note } = useSave(() => undefined);
  const n = (label: string, key: 'startingBalanceMinor' | 'profitTargetBps' | 'dailyLossBps' | 'overallLossBps' | 'riskPerTradeBps' | 'stopGraceSeconds' | 'minTradingDays' | 'maxSampleGapMinutes', scale = 1) => (
    <Field label={label} name={key} type="number" step="any" value={r[key] / scale} onChange={(e) => setR({ ...r, [key]: Math.round(Number(e.target.value) * scale) })} />
  );
  const retry = (patch: Partial<Rules['retry']>) => setR({ ...r, retry: { ...r.retry, ...patch } });
  return (
    <form className="card stack" aria-label="Challenge rules" onSubmit={(e) => { e.preventDefault(); void save(api('/admin/academy/rules', { method: 'PUT', body: r })); }}>
      <p className="muted">Changes apply to challenges started afterwards; running challenges keep the rules they started with.</p>
      <div className="grid grid-3">
        {n(`Starting balance (${r.currency})`, 'startingBalanceMinor', 100)}{n('Profit target (%)', 'profitTargetBps', 100)}{n('Maximum daily loss (%)', 'dailyLossBps', 100)}
        {n('Maximum overall loss (%)', 'overallLossBps', 100)}{n('Maximum risk per trade (%)', 'riskPerTradeBps', 100)}{n('Qualifying trading days', 'minTradingDays')}
        {n('Seconds allowed to set a stop', 'stopGraceSeconds')}{n('Longest equity data gap (minutes)', 'maxSampleGapMinutes')}
        <Field label="Time zone for the daily reset" name="timezone" value={r.timezone} onChange={(e) => setR({ ...r, timezone: e.target.value })} />
        <Field label="Account currency" name="currency" value={r.currency} onChange={(e) => setR({ ...r, currency: e.target.value.toUpperCase() })} />
        <Select label="Overall loss" value={r.overallMode} onChange={(v) => setR({ ...r, overallMode: v })}><option value="static">Static</option><option value="trailing">Trailing</option></Select>
      </div>
      <Check label="Stop loss is mandatory" checked={r.stopRequired} onChange={(v) => setR({ ...r, stopRequired: v })} />
      <h3>Retry policy</h3>
      <Check label="Failed students may restart" checked={r.retry.enabled} onChange={(v) => retry({ enabled: v })} />
      <Check label="A new demo account is required" checked={r.retry.newAccountRequired} onChange={(v) => retry({ newAccountRequired: v })} />
      <Check label="The Final Exam must be passed again" checked={r.retry.examRetakeRequired} onChange={(v) => retry({ examRetakeRequired: v })} />
      <div className="grid grid-2">
        <Field label="Total attempts allowed (blank = unlimited)" name="maxAttempts" type="number" min={2} value={r.retry.maxAttempts ?? ''} onChange={(e) => retry({ maxAttempts: num(e.target.value) })} />
        <Field label="Waiting period (days)" name="waitDays" type="number" min={0} value={r.retry.waitDays} onChange={(e) => retry({ waitDays: Number(e.target.value) })} />
      </div>
      {note}<div><Button type="submit">Save rules</Button></div>
    </form>
  );
}
function RulesTab() {
  const data = useAsync(() => api<{ rules: Rules }>('/admin/academy/rules'));
  return data.status === 'ready' ? <RulesForm initial={data.data.rules} /> : data.status === 'error' ? <ErrorState message={data.error.message} onRetry={data.reload} /> : <Spinner />;
}

// ------------------------------------------------------------------------------------------------------- students
interface StudentDetail {
  attempts: { assessment: string; number: number; scoreBp: number | null; passed: boolean | null }[];
  challenges: { id: string; number: number; status: string; lastSyncAt: string | null; metrics: { equityMinor: number; tradingDays: number } | null; violations: { id: string; rule: string; status: string; explanation: string; occurredAt: string }[] }[];
  certificates: { id: string; number: string; revokedAt: string | null }[];
}
function Student({ id }: { id: string }) {
  const [version, setVersion] = useState(0);
  const data = useAsync(() => api<StudentDetail>(`/admin/academy/students/${id}`), `${id}:${version}`);
  const { save, note } = useSave(() => setVersion((v) => v + 1));
  const [why, setWhy] = useState('');
  if (data.status !== 'ready') return <Spinner />;
  const d = data.data;
  const decide = (vid: string, decision: string) => void save(api(`/admin/academy/violations/${vid}/review`, { method: 'POST', body: { decision, note: why } }));
  return (
    <div className="stack">
      {note}
      <Field label="Reason for your decision (required to review or revoke)" name={`why-${id}`} value={why} onChange={(e) => setWhy(e.target.value)} />
      <ul className="plain-list">{d.attempts.map((a, i) => <li key={i}>{a.assessment}, attempt {a.number}: {a.scoreBp === null ? 'open' : `${a.scoreBp / 100}% (${a.passed ? 'passed' : 'not passed'})`}</li>)}</ul>
      {d.challenges.map((c) => (
        <div key={c.id}>
          <p><strong>Challenge {c.number}: {STATE_LABEL[c.status]}</strong>{c.metrics && ` equity ${money(c.metrics.equityMinor)}, ${c.metrics.tradingDays} days`}. Synced {when(c.lastSyncAt)}.</p>
          {c.violations.map((v) => (
            <div key={v.id} className="review-row">{v.rule.replace(/_/g, ' ')} ({v.status}): {v.explanation}
              {v.status === 'review' && <div className="row"><Button small variant="secondary" onClick={() => decide(v.id, 'dismissed')}>Accept as compliant</Button><Button small variant="secondary" onClick={() => decide(v.id, 'confirmed')}>Confirm breach</Button></div>}
            </div>
          ))}
        </div>
      ))}
      {d.certificates.map((c) => <div key={c.id} className="row">Certificate {c.number}{c.revokedAt ? ' (revoked)' : <Button small variant="secondary" onClick={() => void save(api(`/admin/academy/certificates/${c.id}/revoke`, { method: 'POST', body: { reason: why } }))}>Revoke</Button>}</div>)}
    </div>
  );
}
const OVERVIEW: [string, string][] = [['enrolled', 'Enrolled'], ['progressing', 'Passing lessons'], ['examPassed', 'Passed the final exam'], ['inChallenge', 'In the challenge'], ['challengePassed', 'Challenges passed'], ['challengeFailed', 'Challenges failed'], ['needsReview', 'Findings to review'], ['certificates', 'Certificates']];
function Students() {
  const counts = useAsync(() => api<Record<string, number>>('/admin/academy/overview'));
  const list = useAsync(() => api<{ students: { id: string; name: string; email: string; passed: number; required: number; examPassed: boolean; challenge: string }[] }>('/admin/academy/students'));
  return (
    <div className="stack">
      {counts.status === 'ready' && <div className="grid grid-3">{OVERVIEW.map(([k, label]) => <div key={k} className="card stat"><span className="muted small">{label}</span><strong>{counts.data[k]}</strong></div>)}</div>}
      {list.status === 'loading' && <Spinner />}
      {list.status === 'error' && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {list.status === 'ready' && (list.data.students ?? []).map((s) => <StudentRow key={s.id} s={s} />)}
    </div>
  );
}
function StudentRow({ s }: { s: { id: string; name: string; email: string; passed: number; required: number; examPassed: boolean; challenge: string } }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="card" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{s.name} ({s.email}): {s.passed}/{s.required} lessons, exam {s.examPassed ? 'passed' : 'not passed'}, challenge {STATE_LABEL[s.challenge]}</summary>
      {open && <Student id={s.id} />}
    </details>
  );
}

const TABS = [['students', 'Students'], ['content', 'Course content'], ['rules', 'Challenge rules']] as const;
export default function AdminAcademy() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('students');
  return (
    <div className="stack">
      <div className="page-head"><h1>Trading Academy administration</h1></div>
      <div className="tabs-row" role="tablist">{TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{label}</button>)}</div>
      {tab === 'students' ? <Students /> : tab === 'content' ? <Content /> : <RulesTab />}
    </div>
  );
}
