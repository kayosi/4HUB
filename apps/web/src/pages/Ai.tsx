import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { requestKey, type AiConversation, type AiIntent, type AiMessage, type AiMode, type AiReply, type AiStatus } from '../lib/ai';
import { Message } from '../components/ai/Message';
import { Alert, Badge, Button, ButtonLink, Card, Spinner } from '../components/ui';
import { ErrorState } from '../components/ui/states';

const SUGGESTIONS: [string, AiMode][] = [
  ['Explain the Golden Bull Strategy.', 'ask'], ['What should I look for before entering a trade?', 'ask'], ['Explain the latest XAUUSD signal.', 'ask'],
  ['Analyse this chart.', 'chart'], ['Help me review my trading mistakes.', 'journal'],
];
const MODES: [AiMode, string][] = [['ask', 'Ask'], ['chart', 'Chart analysis'], ['journal', 'Journal review']];
const TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1', 'MN'];

interface Pending { path: string; body: unknown; shown: string; kind: AiMessage['kind']; followUp: boolean }

export default function Ai() {
  const intent = (useLocation().state ?? {}) as AiIntent;
  const status = useAsync(() => api<AiStatus>('/ai/status'));
  const history = useAsync(() => api<{ conversations: AiConversation[] }>('/ai/conversations'));
  const [mode, setMode] = useState<AiMode>(intent.mode ?? 'ask');
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [conversationId, setConversationId] = useState<string>();
  const [text, setText] = useState(intent.question ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | Error>();
  const [retry, setRetry] = useState<Pending>();
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<string>();
  const [chart, setChart] = useState({ instrument: '', timeframe: '', session: '' });
  const [days, setDays] = useState(30);
  const explained = useRef(false);

  const s = status.status === 'ready' ? status.data : undefined;
  const locked = !!s && !s.premium && mode !== 'ask';
  const blocked = busy || !s || !s.configured || s.remaining === 0 || locked;

  // The preview address is made when a file is chosen; this only releases it when it is replaced or the page closes.
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const choose = (f?: File) => { setFile(f); setPreview(f && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(f) : undefined); };

  const send = async (p: Pending) => {
    setBusy(true); setError(undefined); setRetry(undefined);
    const mine: AiMessage = { id: requestKey(), role: 'user', kind: p.kind, content: p.shown };
    setMessages((m) => [...(p.followUp ? m : []), mine]);
    try {
      const r = await api<AiReply>(p.path, { method: 'POST', body: p.body });
      setMessages((m) => [...m, r.message]);
      // Only a chat can be continued; other kinds are stored as their own conversation.
      setConversationId(r.message.kind === 'chat' ? r.conversationId ?? undefined : undefined);
      setText(''); choose();
      status.reload(); history.reload();
    } catch (e) {
      setMessages((m) => m.filter((x) => x.id !== mine.id));
      setError(e as Error); setRetry(p); status.reload();
    } finally { setBusy(false); }
  };

  // "Explain this signal": runs once. The key travels in the router state, so a reload replays the stored answer instead of charging again.
  useEffect(() => {
    if (!intent.explain || explained.current) return;
    explained.current = true;
    void send({ path: `/ai/signals/${intent.explain}/explain`, body: { requestKey: intent.key ?? requestKey() }, shown: 'Explain this signal', kind: 'signal', followUp: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (blocked) return;
    const q = text.trim();
    const key = requestKey();
    if (mode === 'chart') {
      if (!file) return setError(new Error('Choose a chart screenshot first.'));
      if (file.size > s!.maxImageMb * 1024 * 1024) return setError(new Error(`Choose an image of ${s!.maxImageMb} MB or less.`));
      const form = new FormData();
      // Fields go before the file so the server has them when it reads the upload.
      for (const [k, v] of Object.entries({ requestKey: key, ...chart, notes: q.slice(0, 500) })) form.append(k, v);
      form.append('image', file);
      return void send({ path: '/ai/chart', body: form, shown: `Analyse this chart ${chart.instrument} ${chart.timeframe}`.trim(), kind: 'chart', followUp: false });
    }
    if (q.length < 2) return setError(new Error('Type a question first.'));
    if (mode === 'journal') return void send({ path: '/ai/journal', body: { question: q, requestKey: key, days }, shown: q, kind: 'journal', followUp: false });
    void send({ path: '/ai/chat', body: { message: q, requestKey: key, ...(conversationId ? { conversationId } : {}) }, shown: q, kind: 'chat', followUp: !!conversationId });
  };

  const reset = () => { setMessages([]); setConversationId(undefined); setError(undefined); setRetry(undefined); setText(''); choose(); };
  const open = async (id: string) => {
    setError(undefined); setRetry(undefined);
    try {
      const r = await api<{ messages: AiMessage[] }>(`/ai/conversations/${id}`);
      setMessages(r.messages);
      setConversationId(r.messages.at(-1)?.kind === 'chat' ? id : undefined);
      setMode('ask');
    } catch (e) { setError(e as Error); }
  };
  const remove = async (id: string) => {
    try { await api(`/ai/conversations/${id}`, { method: 'DELETE' }); if (id === conversationId) reset(); history.reload(); }
    catch (e) { setError(e as Error); }
  };
  const limitReached = s?.remaining === 0 || (error instanceof ApiError && error.code === 'AI_LIMIT_REACHED');

  return (
    <div className="stack ai-page">
      <div className="page-head">
        <h1>4HUB AI</h1>
        <p className="muted">Your trading education and analysis assistant. It has no live market data and does not give trade instructions.</p>
      </div>
      {status.status === 'loading' && <Spinner label="Loading 4HUB AI" />}
      {status.status === 'error' && <ErrorState message={status.error.message} onRetry={status.reload} />}
      {s && (
        <p className="row small">
          <Badge accent>{s.premium ? 'Premium' : 'Free'}</Badge>
          <span className="muted">{s.remaining} of {s.limit} requests left today. Resets at 00:00 UTC.</span>
          <Button small variant="ghost" onClick={reset}>New conversation</Button>
        </p>
      )}
      {s && !s.configured && <Alert kind="info">4HUB AI is not switched on for this site yet. Nothing you type here will be answered until it is.</Alert>}

      <div className="tabs" role="group" aria-label="What would you like help with">
        {MODES.map(([m, label]) => <button key={m} type="button" className={mode === m ? 'active' : ''} aria-pressed={mode === m} onClick={() => { setMode(m); setError(undefined); }}>{label}</button>)}
      </div>

      {messages.length === 0 && !busy && (
        <div className="row ai-suggestions" aria-label="Suggested questions" role="group">
          {SUGGESTIONS.map(([q, m]) => <Button key={q} small variant="secondary" onClick={() => { setMode(m); setText(m === 'chart' ? '' : q); setError(undefined); }}>{q}</Button>)}
        </div>
      )}
      <div className="stack" aria-live="polite">
        {messages.map((m) => <Message key={m.id} message={m} />)}
        {busy && <Spinner label={mode === 'chart' ? 'Uploading and analysing your chart' : '4HUB AI is working on your answer'} />}
      </div>

      {error && <Alert>{error.message} {retry && <Button small variant="ghost" onClick={() => void send(retry)}>Try again</Button>}</Alert>}
      {limitReached && !s?.premium && <Alert kind="info">You have used today’s free questions. <ButtonLink to="/pricing" small>Upgrade to premium</ButtonLink></Alert>}

      {locked ? (
        <Card title={`${mode === 'chart' ? 'Chart analysis' : 'Journal review'} is a premium feature`}>
          <p className="muted">Premium members get it with a higher daily allowance.</p>
          <ButtonLink to="/pricing" small>See premium plans</ButtonLink>
        </Card>
      ) : (
        <form className="card stack" onSubmit={submit} noValidate>
          {mode === 'chart' && (
            <>
              <div className="field">
                <label htmlFor="ai-file">Chart screenshot (PNG, JPEG or WebP, up to {s?.maxImageMb ?? 5} MB)</label>
                <input id="ai-file" key={messages.length} className="input ai-file" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { choose(e.target.files?.[0]); setError(undefined); }} />
                <span className="field-hint">The screenshot is sent to our AI provider for this analysis and is not stored by 4HUB.</span>
              </div>
              {preview && <img className="ai-preview" src={preview} alt="Chart you selected" />}
              <div className="row ai-context">
                <label className="field">Instrument<input className="input" list="ai-instruments" maxLength={20} placeholder="XAUUSD" value={chart.instrument} onChange={(e) => setChart({ ...chart, instrument: e.target.value })} /></label>
                <datalist id="ai-instruments"><option value="XAUUSD" /><option value="EURUSD" /><option value="GBPUSD" /><option value="USDJPY" /><option value="BTCUSD" /></datalist>
                <label className="field">Timeframe<select className="input" value={chart.timeframe} onChange={(e) => setChart({ ...chart, timeframe: e.target.value })}><option value="">Not sure</option>{TIMEFRAMES.map((t) => <option key={t}>{t}</option>)}</select></label>
                <label className="field">Session<select className="input" value={chart.session} onChange={(e) => setChart({ ...chart, session: e.target.value })}><option value="">Not sure</option><option>Asian</option><option>London</option><option>New York</option></select></label>
              </div>
            </>
          )}
          {mode === 'journal' && (
            <>
              <p className="field-hint">To answer, 4HUB sends our AI provider your journal entries (up to 30, shortened), closed-trade figures and active goals from the period below. Only your own records are used.</p>
              <label className="field">Period<select className="input" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select></label>
            </>
          )}
          <label className="field">{mode === 'chart' ? 'Anything to add? (optional)' : 'Your message'}
            <textarea className="input" rows={3} maxLength={mode === 'chart' ? 500 : mode === 'journal' ? 1000 : 2000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask about a chart, signal or trading strategy..." />
          </label>
          <div className="row"><Button type="submit" loading={busy} disabled={blocked}>{mode === 'chart' ? 'Analyse chart' : 'Send'}</Button></div>
        </form>
      )}

      <Card title="Your conversations">
        {history.status === 'loading' && <Spinner />}
        {history.status === 'error' && <ErrorState message={history.error.message} onRetry={history.reload} />}
        {history.status === 'ready' && (history.data.conversations.length === 0
          ? <p className="muted small">Your conversations will appear here.</p>
          : <ul className="plain-list">{history.data.conversations.map((c) => (
            <li key={c.id} className="row row-between">
              <button type="button" className="btn btn-ghost btn-sm ai-history" onClick={() => void open(c.id)}>{c.title}</button>
              <Button small variant="ghost" aria-label={`Delete conversation: ${c.title}`} onClick={() => void remove(c.id)}>Delete</Button>
            </li>
          ))}</ul>)}
        {s && <p className="muted small">Only you can see these. They are removed after {s.retentionDays} days without activity.</p>}
      </Card>
    </div>
  );
}
