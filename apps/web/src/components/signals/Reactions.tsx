import { REACTIONS, type ReactionType, type Stats } from '../../lib/signals';

/**
 * The five reactions. They express how a member feels about a signal; they are NOT results: they never change the signal's outcome or the track record.
 * Each button announces its meaning and count to screen readers, and shows the meaning as a tooltip.
 */
export function ReactionBar({ stats, mine, disabled, onPick }: { stats: Stats; mine: ReactionType | null; disabled?: boolean; onPick: (t: ReactionType) => void }) {
  return (
    <div className="reactions" role="group" aria-label="Your reaction to this signal">
      {REACTIONS.map((r) => {
        const n = stats.reactions[r.type];
        return (
          <button key={r.type} type="button" className="reaction" aria-pressed={mine === r.type} disabled={disabled} title={r.hint} onClick={() => onPick(r.type)}
            aria-label={`${r.label}: ${n} ${n === 1 ? 'reaction' : 'reactions'}${mine === r.type ? ', your reaction' : ''}`}>
            <span className="reaction-emoji" aria-hidden="true">{r.emoji}</span>
            <span className="reaction-count" aria-hidden="true">{n}</span>
          </button>
        );
      })}
      <span className="muted small reaction-note">Reactions are opinions, not results.</span>
    </div>
  );
}
