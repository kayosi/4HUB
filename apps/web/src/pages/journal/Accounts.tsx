import { useState } from 'react';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import type { Account, Mt5Status } from '../../lib/journal';
import { shortDateTime } from '../../lib/journal';
import { Alert, Badge, Button, Card, Spinner } from '../../components/ui';
import { ErrorState } from '../../components/ui/states';

/** The honest state of MT5 import. There is no connector yet, so this says so, lists what is needed, and never shows a connected status that is not real. */
export default function Accounts() {
  const s = useAsync(() => api<{ mt5: Mt5Status; accounts: Account[] }>('/journal/status'));
  const [msg, setMsg] = useState<string>();
  if (s.status === 'loading') return <Spinner label="Loading connection status" />;
  if (s.status === 'error') return <ErrorState message={s.error.message} onRetry={s.reload} />;
  const { mt5, accounts } = s.data;
  const disconnect = async (a: Account) => {
    try { await api(`/journal/accounts/${a.id}`, { method: 'DELETE' }); setMsg('Account disconnected. Your notes and imported history are kept.'); s.reload(); }
    catch (e) { setMsg(e instanceof Error ? e.message : 'Could not disconnect'); }
  };
  return (
    <div className="stack">
      <Card title="MT5 connection">
        <p><Badge>{mt5.available ? 'Available' : 'Not available yet'}</Badge></p>
        <p>{mt5.reason}</p>
        <p className="muted">
          When it is available it will be <strong>read-only</strong>: it can read your closed trades into this journal, and nothing else. It will never place or change orders,
          move money, or copy trades. 4Hub Trading Lab will never ask for your broker password or a one-time code, and you will be asked for your consent first.
        </p>
        {!mt5.available && (
          <details>
            <summary>What is needed to switch this on</summary>
            <ul className="plain-list">{mt5.requirements.map((r) => <li key={r}>{r}</li>)}</ul>
          </details>
        )}
      </Card>
      {msg && <Alert kind="success">{msg}</Alert>}
      <Card title="Your accounts">
        {accounts.length === 0 ? <p className="muted">No account is connected. Your journal notes and goals work without one.</p> : (
          <ul className="plain-list">
            {accounts.map((a) => (
              <li key={a.id} className="row row-between">
                <span><strong>{a.label || a.provider}</strong> <Badge>{a.status}</Badge>
                  <span className="muted small"> · {a.lastSyncedAt ? `last synced ${shortDateTime(a.lastSyncedAt)}` : 'never synced'}{a.lastSyncStatus === 'error' && a.lastSyncError ? ` (error: ${a.lastSyncError})` : ''}</span></span>
                {a.status !== 'disconnected' && <Button variant="secondary" small onClick={() => disconnect(a)}>Disconnect</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
