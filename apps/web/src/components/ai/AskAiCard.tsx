import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import type { AiStatus } from '../../lib/ai';
import { Alert, Button, ButtonLink, Card, Spinner } from '../ui';
import { ErrorState } from '../ui/states';

/** Overview quick access. It only carries the question to /ai; nothing is sent to the model until the member presses Send there. */
export function AskAiCard() {
  const navigate = useNavigate();
  const [question, setQuestion] = useState('');
  const [error, setError] = useState<string>();
  const s = useAsync(() => api<AiStatus>('/ai/status'));
  const status = s.status === 'ready' ? s.data : undefined;
  const spent = status?.remaining === 0;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (question.trim().length < 2) return setError('Type a question first.');
    navigate('/ai', { state: { question: question.trim() } });
  };
  return (
    <Card title="Ask 4HUB AI">
      <p className="muted small">Get trading insights, understand signals and learn the Golden Bull Strategy.</p>
      {s.status === 'loading' && <Spinner label="Checking your allowance" />}
      {s.status === 'error' && <ErrorState message={s.error.message} onRetry={s.reload} />}
      {status && !status.configured && <Alert kind="info">4HUB AI is not switched on yet.</Alert>}
      <form className="ai-quick" onSubmit={submit} noValidate>
        <input className="input" aria-label="Question for 4HUB AI" placeholder="Ask about a chart, signal or trading strategy..." maxLength={2000}
          value={question} onChange={(e) => { setQuestion(e.target.value); setError(undefined); }} />
        <Button type="submit" small disabled={spent || status?.configured === false}>Ask</Button>
      </form>
      {error && <p className="field-error" role="alert">{error}</p>}
      {status && !status.premium && <p className="small muted">{status.remaining} of {status.limit} free questions left today.</p>}
      {spent && !status?.premium && <ButtonLink to="/pricing" small>Upgrade for more questions</ButtonLink>}
    </Card>
  );
}
