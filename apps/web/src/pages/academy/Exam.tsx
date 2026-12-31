import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import type { Summary } from '../../lib/academy';
import { Alert, Spinner } from '../../components/ui';
import { ErrorState } from '../../components/ui/states';
import Assessment from './Assessment';

interface Exam { unlocked: boolean; available: boolean; passed: boolean; assessment: Summary | null }

export default function ExamPage() {
  const [version, setVersion] = useState(0);
  const data = useAsync(() => api<Exam>('/academy/exam'), String(version));
  const [last, setLast] = useState<Exam>();
  if (data.status === 'ready' && data.data !== last) setLast(data.data);
  if (data.status === 'error') return <ErrorState message={data.error.message} onRetry={data.reload} />;
  if (!last) return <Spinner label="Loading the exam" />;
  return (
    <div className="stack">
      <div className="page-head"><h1>Final Exam</h1></div>
      {last.passed && <Alert kind="success">You have passed the Final Exam. <Link to="/academy/challenge">Go to the Demo Challenge</Link>.</Alert>}
      {!last.unlocked && !last.passed && (
        <div className="card stack"><h2>Locked</h2><p>{last.available ? 'Complete and pass all required lessons to unlock.' : 'The final examination has not been published yet.'}</p><p><Link to="/academy">Open My Course</Link></p></div>
      )}
      {last.assessment && <Assessment summary={last.assessment} title="Examination" onChanged={() => setVersion((v) => v + 1)} />}
    </div>
  );
}
