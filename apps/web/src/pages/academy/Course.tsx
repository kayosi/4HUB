import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { STATE_LABEL, when, type Summary } from '../../lib/academy';
import { Alert, Badge, Button, Spinner } from '../../components/ui';
import { EmptyState, ErrorState } from '../../components/ui/states';
import Assessment from './Assessment';

interface Overview {
  course: { title: string; description: string | null } | null; enrolled: boolean;
  modules: { id: string; title: string; lessons: { id: string; title: string; required: boolean; state: string }[] }[];
  progress: { percent: number; required: number; passed: number; remaining: number; completedModules: number; nextLessonId: string | null; latestActivity: string | null };
  results: { lesson: string; score: number; passed: boolean; number: number; at: string }[];
}

export function CourseHome() {
  const data = useAsync(() => api<Overview>('/academy/course'));
  const [problem, setProblem] = useState<string>();
  if (data.status === 'loading') return <Spinner label="Loading your course" />;
  if (data.status === 'error') return <ErrorState message={data.error.message} onRetry={data.reload} />;
  const d = data.data;
  if (!d.course) return <EmptyState title="No course published yet" message="Your lessons will appear here when the academy publishes them." />;
  const enrol = () => api('/academy/enroll', { method: 'POST' }).then(data.reload, (e: Error) => setProblem(e.message));
  return (
    <div className="stack">
      <div className="page-head"><h1>My Course</h1><p className="muted">{d.course.title}. {d.course.description}</p></div>
      {problem && <Alert>{problem}</Alert>}
      {!d.enrolled ? <div className="card stack"><p>Enrol to start the lessons and track your progress.</p><div><Button onClick={enrol}>Enrol in this course</Button></div></div> : (
        <section className="card stack" aria-label="Your progress">
          <p><strong>{d.progress.percent}% complete</strong></p>
          <progress max={100} value={d.progress.percent} aria-label="Course completion" />
          <p className="muted small">{d.progress.passed} of {d.progress.required} required lessons passed, {d.progress.remaining} remaining. Modules completed: {d.progress.completedModules}. Latest activity: {when(d.progress.latestActivity)}.</p>
          {d.progress.nextLessonId ? <div><Link className="btn btn-cta" to={`/academy/lessons/${d.progress.nextLessonId}`}>Continue to the next lesson</Link></div>
            : <div><Link className="btn btn-cta" to="/academy/exam">Go to the Final Exam</Link></div>}
        </section>
      )}
      {d.modules.map((m) => (
        <section key={m.id} className="card" aria-label={m.title}>
          <h2>{m.title}</h2>
          <ul className="plain-list">
            {m.lessons.map((l) => (
              <li key={l.id} className="lesson-row">
                {d.enrolled ? <Link to={`/academy/lessons/${l.id}`}>{l.title}</Link> : <span>{l.title}</span>}
                <span className="row">{!l.required && <Badge>Optional</Badge>}<Badge accent={l.state === 'passed'}>{STATE_LABEL[l.state]}</Badge></span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {d.results.length > 0 && (
        <section className="card" aria-label="Recent results">
          <h2>Recent results</h2>
          <ul className="plain-list">{d.results.map((r, i) => <li key={i}>{r.lesson}, attempt {r.number}: {r.score}% ({r.passed ? 'passed' : 'not passed'})</li>)}</ul>
        </section>
      )}
    </div>
  );
}

interface Lesson { lesson: { id: string; title: string; content: string; embedUrl: string | null; requiresAssessment: boolean; passed: boolean }; assessment: Summary | null }

export function LessonPage() {
  const { id = '' } = useParams();
  const [version, setVersion] = useState(0);
  const data = useAsync(() => api<Lesson>(`/academy/lessons/${encodeURIComponent(id)}`), `${id}:${version}`);
  // Keep the page (and the quiz result) on screen while it refreshes after a submission.
  const [last, setLast] = useState<Lesson>();
  if (data.status === 'ready' && data.data !== last) setLast(data.data);
  const d = last?.lesson.id === id ? last : undefined;
  if (data.status === 'error') return <ErrorState message={data.error.message} onRetry={data.reload} />;
  if (!d) return <Spinner label="Loading lesson" />;
  return (
    <div className="stack">
      <p><Link to="/academy">Back to My Course</Link></p>
      <div className="page-head"><h1>{d.lesson.title}</h1>{d.lesson.passed && <Badge accent>Passed</Badge>}</div>
      {d.lesson.embedUrl && <div className="card video-card"><div className="video-media"><iframe src={d.lesson.embedUrl} title={d.lesson.title} allowFullScreen referrerPolicy="strict-origin-when-cross-origin" /></div></div>}
      {d.lesson.content && <article className="card lesson-text">{d.lesson.content}</article>}
      {d.assessment && <Assessment summary={d.assessment} title="Lesson quiz" onChanged={() => setVersion((v) => v + 1)} />}
      {d.lesson.requiresAssessment && !d.assessment && <Alert kind="info">The quiz for this lesson is not available yet.</Alert>}
      {!d.lesson.requiresAssessment && !d.lesson.passed && <div><Button onClick={() => api(`/academy/lessons/${d.lesson.id}/complete`, { method: 'POST' }).then(() => setVersion((v) => v + 1))}>Mark this lesson complete</Button></div>}
    </div>
  );
}
