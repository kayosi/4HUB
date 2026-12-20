import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { shortDate, today, type Goal, type GoalStatus, type GoalUpdate } from '../../lib/journal';
import { Alert, Badge, Button, Card, Field, Spinner } from '../../components/ui';
import { EmptyState, ErrorState } from '../../components/ui/states';

const STATUS: Record<GoalStatus, string> = { active: 'Active', achieved: 'Achieved', missed: 'Missed', paused: 'Paused' };
const fmt = (n: number) => String(Math.round(n * 100) / 100);

/** Progress for one goal. A goal without a target shows its current value and no percentage. */
export function GoalBar({ goal }: { goal: Goal }) {
  const pct = goal.progress === null ? null : Math.round(goal.progress * 100);
  return (
    <div className="goal-bar">
      <div className="row row-between"><strong>{goal.title}</strong><span className="muted small">{goal.targetValue ? `${fmt(goal.currentValue)} / ${fmt(goal.targetValue)} ${goal.unit}` : goal.currentValue > 0 ? `${fmt(goal.currentValue)} ${goal.unit}` : ''}</span></div>
      {pct !== null && <div className="meter" role="progressbar" aria-label={`${goal.title} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>}
    </div>
  );
}

const message = (e: unknown) => (e instanceof ApiError && e.details ? Object.values(e.details).join(' · ') : e instanceof Error ? e.message : 'Something went wrong');

function NewGoal({ onDone }: { onDone: () => void }) {
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const g = (k: string) => String(f.get(k) ?? '').trim();
    const target = g('targetValue') === '' ? null : Number(g('targetValue'));
    if (target !== null && (!Number.isFinite(target) || target <= 0)) return setErr('The target must be a number above zero');
    setBusy(true); setErr(undefined);
    try {
      await api('/journal/goals', { method: 'POST', body: { title: g('title'), description: g('description'), unit: g('unit'), targetValue: target, startDate: g('startDate'), endDate: g('endDate') || null } });
      onDone();
    } catch (x) { setErr(message(x)); } finally { setBusy(false); }
  };
  return (
    <Card title="New goal">
      <form className="stack" onSubmit={submit} noValidate>
        {err && <Alert>{err}</Alert>}
        <Field label="Goal" name="title" maxLength={120} placeholder="e.g. Review my journal every Friday" />
        <Field label="Description (optional)" name="description" maxLength={1000} />
        <div className="form-grid">
          <Field label="Target (optional)" name="targetValue" inputMode="decimal" placeholder="e.g. 4" />
          <Field label="Unit" name="unit" maxLength={30} placeholder="e.g. reviews" />
          <Field label="Start" name="startDate" type="date" defaultValue={today()} />
          <Field label="End (optional)" name="endDate" type="date" />
        </div>
        <p className="muted small">Goals work best when they are about how you trade (following your plan, respecting risk limits, reviewing regularly). A profit target can push you into taking more risk than you planned.</p>
        <Button type="submit" loading={busy}>Save goal</Button>
      </form>
    </Card>
  );
}

function GoalCard({ goal, onChange }: { goal: Goal; onChange: () => void }) {
  const [updates, setUpdates] = useState<GoalUpdate[] | null>(null);
  const [err, setErr] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const run = async (fn: () => Promise<unknown>) => { setErr(undefined); try { await fn(); onChange(); } catch (x) { setErr(message(x)); } };
  const addProgress = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = Number(String(f.get('value')).replace(',', '.'));
    if (!Number.isFinite(v) || v < 0) return setErr('Enter your progress as a number, zero or above');
    void run(async () => { const r = await api<{ updates: GoalUpdate[] }>(`/journal/goals/${goal.id}/progress`, { method: 'POST', body: { value: v, note: String(f.get('note') ?? '').trim() } }); setUpdates(r.updates); });
  };
  const loadHistory = async () => { if (updates === null) setUpdates((await api<{ updates: GoalUpdate[] }>(`/journal/goals/${goal.id}`)).updates); };
  return (
    <Card>
      <div className="stack">
        <div className="row row-between"><h3 style={{ margin: 0 }}>{goal.title}</h3><Badge>{STATUS[goal.status]}</Badge></div>
        {goal.description && <p className="muted" style={{ margin: 0 }}>{goal.description}</p>}
        <GoalBar goal={goal} />
        <p className="muted small" style={{ margin: 0 }}>{shortDate(`${goal.startDate}T00:00:00`)}{goal.endDate ? ` to ${shortDate(`${goal.endDate}T00:00:00`)}` : ' (no end date)'}</p>
        {err && <Alert>{err}</Alert>}
        <form className="filter-bar" onSubmit={addProgress} aria-label={`Update progress for ${goal.title}`}>
          <Field label={`Progress${goal.unit ? ` (${goal.unit})` : ''}`} name="value" inputMode="decimal" defaultValue={fmt(goal.currentValue)} />
          <Field label="Note (optional)" name="note" maxLength={300} />
          <Button type="submit" variant="secondary" small>Update progress</Button>
        </form>
        <div className="row">
          <label className="muted small" htmlFor={`st-${goal.id}`}>Status</label>
          <select id={`st-${goal.id}`} className="input" value={goal.status} onChange={(e) => void run(() => api(`/journal/goals/${goal.id}`, { method: 'PATCH', body: { status: e.target.value } }))}>
            {(Object.keys(STATUS) as GoalStatus[]).map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}
          </select>
        </div>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get('reflection') ?? '').trim(); void run(() => api(`/journal/goals/${goal.id}`, { method: 'PATCH', body: { reflection: v } })); }}>
          <div className="field"><label htmlFor={`rf-${goal.id}`}>Reflection</label>
            <textarea id={`rf-${goal.id}`} name="reflection" className="input" defaultValue={goal.reflection} maxLength={2000} placeholder="What is helping or getting in the way?" /></div>
          <Button type="submit" variant="ghost" small>Save reflection</Button>
        </form>
        <details onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) void loadHistory(); }}>
          <summary>Progress history</summary>
          {updates === null ? <p className="muted">Loading…</p> : updates.length === 0 ? <p className="muted">No updates yet.</p> : (
            <ul className="plain-list">{updates.map((u) => <li key={u.id}>{fmt(u.value)} {goal.unit} <span className="muted small">· {shortDate(u.createdAt)}{u.note ? ` · ${u.note}` : ''}</span></li>)}</ul>
          )}
        </details>
        <div>
          {confirm ? <><Button variant="secondary" small onClick={() => void run(() => api(`/journal/goals/${goal.id}`, { method: 'DELETE' }))}>Confirm delete</Button>{' '}<Button variant="ghost" small onClick={() => setConfirm(false)}>Cancel</Button></>
            : <Button variant="ghost" small onClick={() => setConfirm(true)}>Delete goal</Button>}
        </div>
      </div>
    </Card>
  );
}

export default function Goals() {
  const s = useAsync(() => api<{ goals: Goal[] }>('/journal/goals'));
  const [adding, setAdding] = useState(false);
  if (s.status === 'loading') return <Spinner label="Loading goals" />;
  if (s.status === 'error') return <ErrorState message={s.error.message} onRetry={s.reload} />;
  return (
    <div className="stack">
      <div className="row row-between"><h2 style={{ margin: 0, fontSize: '1.2rem' }}>Your goals</h2>{!adding && <Button variant="cta" onClick={() => setAdding(true)}>New goal</Button>}</div>
      {adding && <NewGoal onDone={() => { setAdding(false); s.reload(); }} />}
      {s.data.goals.length === 0 && !adding && <Card><EmptyState title="No goals yet" message="Set a goal for how you want to trade, then record your progress as you go." /></Card>}
      {s.data.goals.map((g) => <GoalCard key={g.id} goal={g} onChange={s.reload} />)}
    </div>
  );
}
