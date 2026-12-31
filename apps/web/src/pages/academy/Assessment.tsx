import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { when, type Answer, type Attempt, type Feedback, type Question, type Summary } from '../../lib/academy';
import { Alert, Button } from '../../components/ui';

const answered = (q: Question, a: Answer | undefined) =>
  typeof a === 'string' ? a.trim() !== '' : Array.isArray(a) ? a.length > 0 : !!a && Object.values(a).filter(Boolean).length === q.options.length;

function QuestionInput({ q, value, onChange, n }: { q: Question; value: Answer | undefined; onChange: (a: Answer) => void; n: number }) {
  const list = Array.isArray(value) ? value : [];
  const pairs = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return (
    <fieldset className="card stack question">
      <legend>{n}. {q.prompt} <span className="muted small">({q.points} {q.points === 1 ? 'point' : 'points'}{q.type === 'multiple' ? ', choose all that apply' : ''})</span></legend>
      {q.type === 'short' && <input className="input" aria-label={`Answer to question ${n}`} maxLength={500} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} />}
      {(q.type === 'single' || q.type === 'truefalse') && q.options.map((o) => (
        <label key={o.id} className="choice"><input type="radio" name={q.id} checked={value === o.id} onChange={() => onChange(o.id)} /> {o.text}</label>
      ))}
      {q.type === 'multiple' && q.options.map((o) => (
        <label key={o.id} className="choice"><input type="checkbox" checked={list.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...list, o.id] : list.filter((x) => x !== o.id))} /> {o.text}</label>
      ))}
      {q.type === 'matching' && q.options.map((o) => (
        <label key={o.id} className="field">{o.text}
          <select className="input" value={pairs[o.id] ?? ''} onChange={(e) => onChange({ ...pairs, [o.id]: e.target.value })}>
            <option value="">Choose a match</option>
            {q.matches?.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
      ))}
    </fieldset>
  );
}

function Runner({ initial, onDone }: { initial: Attempt; onDone: (a: Attempt, f: Feedback | null) => void }) {
  const [answers, setAnswers] = useState<Record<string, Answer>>(initial.answers ?? {});
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  // The server's clock decides. The difference to this device is measured once.
  const [skew] = useState(() => Date.parse(initial.serverNow) - Date.now());
  const [now, setNow] = useState(() => Date.now());
  const dirty = useRef(false);
  const finished = useRef(false);
  const left = initial.expiresAt ? Math.max(0, Math.floor((Date.parse(initial.expiresAt) - (now + skew)) / 1000)) : null;
  const questions = initial.questions ?? [];
  const count = questions.filter((q) => answered(q, answers[q.id])).length;

  useEffect(() => {
    if (!initial.expiresAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [initial.expiresAt]);
  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(() => {
      api(`/academy/attempts/${initial.id}/answers`, { method: 'PUT', body: { answers } }).then(
        () => setProblem(undefined),
        () => setProblem('Your latest answers are not saved yet. Check your connection; they are sent again when you change an answer or submit.'));
    }, 800);
    return () => clearTimeout(t);
  }, [answers, initial.id]);

  const submit = async () => {
    setBusy(true); setProblem(undefined);
    try {
      const r = await api<{ attempt: Attempt; feedback: Feedback | null }>(`/academy/attempts/${initial.id}/submit`, { method: 'POST', body: { answers } });
      onDone(r.attempt, r.feedback);
    } catch (err) {
      // Already closed (time ran out, or submitted in another tab): show the stored result.
      try {
        const r = await api<{ attempt: Attempt; feedback: Feedback | null }>(`/academy/attempts/${initial.id}`);
        if (r.attempt.status === 'submitted') return onDone(r.attempt, r.feedback);
      } catch { /* report the original problem */ }
      setProblem((err as Error).message); setBusy(false);
    }
  };
  useEffect(() => {
    if (left === 0 && !finished.current) { finished.current = true; void submit(); }
  });

  return (
    <div className="stack">
      <div className="card exam-bar">
        <span>{count} of {questions.length} answered</span>
        <progress max={questions.length} value={count} aria-label="Questions answered" />
        {left !== null && <span role="timer">Time left {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>}
      </div>
      {questions.map((q, i) => <QuestionInput key={q.id} q={q} n={i + 1} value={answers[q.id]} onChange={(a) => { dirty.current = true; setAnswers((p) => ({ ...p, [q.id]: a })); }} />)}
      {problem && <Alert>{problem}</Alert>}
      {confirm ? (
        <div className="card stack">
          <p>Submit now? {questions.length - count > 0 ? `${questions.length - count} question(s) are unanswered. ` : ''}You cannot change answers afterwards.</p>
          <div className="row"><Button loading={busy} onClick={submit}>Submit answers</Button><Button variant="secondary" onClick={() => setConfirm(false)}>Keep working</Button></div>
        </div>
      ) : <div><Button onClick={() => setConfirm(true)}>Finish</Button></div>}
    </div>
  );
}

/** Start, resume and review one assessment. Used for lesson quizzes and the final exam. */
export default function Assessment({ summary, title, onChanged }: { summary: Summary; title: string; onChanged: () => void }) {
  const [attempt, setAttempt] = useState<Attempt>();
  const [result, setResult] = useState<{ attempt: Attempt; feedback: Feedback | null }>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true); setProblem(undefined); setResult(undefined);
    try { setAttempt((await api<{ attempt: Attempt }>(`/academy/assessments/${summary.id}/attempts`, { method: 'POST' })).attempt); }
    catch (err) { setProblem((err as Error).message); }
    setBusy(false);
  };

  if (attempt) return <Runner key={attempt.id} initial={attempt} onDone={(a, f) => { setAttempt(undefined); setResult({ attempt: a, feedback: f }); onChanged(); }} />;
  return (
    <section className="card stack" aria-label={title}>
      <h2>{title}</h2>
      <p className="muted">
        {summary.questionCount} question(s). Pass mark {summary.passMark}%. {summary.durationMinutes ? `${summary.durationMinutes} minutes; the clock keeps running if you leave, and saved answers are submitted when it ends. ` : ''}
        {summary.attemptsLeft === null ? 'Unlimited attempts.' : `${summary.attemptsLeft} attempt(s) left.`}
      </p>
      {result && (
        <Alert kind={result.attempt.passed ? 'success' : 'error'}>
          {result.attempt.passed ? 'Passed' : 'Not passed'}: {result.attempt.score}% (pass mark {result.attempt.passMark}%).{result.attempt.autoSubmitted ? ' Time ran out.' : ''}
        </Alert>
      )}
      {result?.feedback && result.feedback.revisit.length > 0 && <p>Topics to revisit: {result.feedback.revisit.join(', ')}.</p>}
      {result?.feedback?.questions.map((q) => (
        <div key={q.id} className="review-row">
          <p><strong>{q.correct ? 'Correct' : 'Incorrect'}</strong> ({q.earned}/{q.points}): {q.prompt}</p>
          {q.correctAnswer && <p className="muted small">Answer: {q.correctAnswer}</p>}
          {q.explanation && <p className="muted small">{q.explanation}</p>}
        </div>
      ))}
      {problem && <Alert>{problem}</Alert>}
      {summary.blocked ? <p className="muted">{summary.blocked}{summary.retryAt ? ` Next attempt after ${when(summary.retryAt)}.` : ''}</p>
        : <div><Button loading={busy} onClick={start}>{summary.openAttemptId ? 'Resume attempt' : summary.attempts.length ? 'Try again' : 'Start'}</Button></div>}
      {summary.attempts.some((a) => a.status === 'submitted') && (
        <ul className="plain-list small muted">
          {summary.attempts.filter((a) => a.status === 'submitted').map((a) => <li key={a.id}>Attempt {a.number}: {a.score}%, {a.passed ? 'passed' : 'not passed'} ({when(a.at)})</li>)}
        </ul>
      )}
    </section>
  );
}
