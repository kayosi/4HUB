import type { AiMessage } from '../../lib/ai';

/** Model text is rendered only as React text nodes: headings and bold markers are tidied, nothing becomes markup or a link. */
function Body({ text }: { text: string }) {
  return (
    <div className="ai-text">
      {text.split('\n').map((line, i) => {
        const heading = /^\s*#{1,4}\s+(.*)$/.exec(line) ?? /^\s*\*\*([^*]+)\*\*:?\s*$/.exec(line);
        const clean = (heading ? heading[1]! : line).replace(/\*\*/g, '');
        return heading ? <h3 key={i}>{clean}</h3> : <p key={i}>{clean}</p>;
      })}
    </div>
  );
}

export function Message({ message: m }: { message: AiMessage }) {
  const mine = m.role === 'user';
  return (
    <article className={`ai-msg${mine ? ' ai-msg-user' : ''}`} aria-label={mine ? 'You asked' : '4HUB AI answered'}>
      <strong className="small muted">{mine ? 'You' : '4HUB AI'}</strong>
      <Body text={m.content} />
      {!mine && !!m.sources?.length && <p className="small muted">4HUB material used: {m.sources.join(', ')}</p>}
      {!mine && m.disclaimer && <p className="ai-disclaimer small">{m.disclaimer}</p>}
    </article>
  );
}
