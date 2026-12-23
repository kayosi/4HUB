import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth, type User } from '../auth/AuthContext';
import { api, ApiError } from '../lib/api';
import { Alert, Badge, Button, Card } from '../components/ui';

type Prefs = User['notificationPrefs'];

/** The three kinds the member can switch off. These are exactly the preferences the server applies when it creates a notification. */
const OPTIONS: { key: keyof Prefs; label: string; hint: string }[] = [
  { key: 'newSignals', label: 'New signals', hint: 'When a new trading signal is published.' },
  { key: 'signalUpdates', label: 'Signal updates and results', hint: 'When a signal changes or closes. Updates to premium signals are only sent to members who can view them.' },
  { key: 'announcements', label: 'Announcements', hint: 'News from the 4Hub Trading Lab team. Important notices, such as security or service changes, are always sent.' },
];

/** Account notices that matter for the member's money, access or safety. They cannot be switched off, so the page says so. */
const ALWAYS_ON: { label: string; hint: string }[] = [
  { label: 'Payments', hint: 'Payments received, failed payments and refunds.' },
  { label: 'Subscription', hint: 'When your plan starts, renews, is about to end or has ended.' },
  { label: 'Community', hint: 'Moderator actions on your messages or account, and the outcome of reports you filed.' },
];

export default function NotificationPreferences() {
  const { user, setUser } = useAuth();
  const [draft, setDraft] = useState<Prefs | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string }>();
  if (!user) return null;

  const saved = user.notificationPrefs;
  const current = draft ?? saved;
  const dirty = OPTIONS.some((o) => current[o.key] !== saved[o.key]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(undefined);
    try {
      // Only the preferences are sent, so saving here can never overwrite anything else on the profile.
      const r = await api<{ user: User }>('/me', { method: 'PATCH', body: { notificationPrefs: current } });
      setUser(r.user);
      setDraft(null);
      setMsg({ kind: 'success', text: 'Preferences saved. They apply to notifications created from now on.' });
    } catch (err) {
      setMsg({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not save your preferences. Please try again.' });
    } finally { setBusy(false); }
  };

  return (
    <div className="stack">
      <p className="small"><Link to="/notifications">← Notifications</Link></p>
      <div className="page-head"><h1>Notification preferences</h1><p className="muted">Choose which notifications you receive in 4Hub Trading Lab.</p></div>

      <Card title="You can choose">
        <form className="stack" onSubmit={submit} aria-label="Notification preferences">
          {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
          <fieldset className="pref-set">
            <legend className="sr-only">Notifications you can switch on or off</legend>
            {OPTIONS.map((o) => (
              <div key={o.key} className="pref-row">
                <label className="check">
                  <input type="checkbox" checked={current[o.key]} aria-describedby={`pref-${o.key}`} onChange={(e) => setDraft({ ...current, [o.key]: e.target.checked })} />
                  <span>{o.label}</span>
                </label>
                <p id={`pref-${o.key}`} className="field-hint">{o.hint}</p>
              </div>
            ))}
          </fieldset>
          <div className="row">
            <Button type="submit" loading={busy} disabled={!dirty}>Save preferences</Button>
            {dirty && <Button type="button" variant="ghost" disabled={busy} onClick={() => { setDraft(null); setMsg(undefined); }}>Discard changes</Button>}
          </div>
        </form>
      </Card>

      <Card title="Always on">
        <p className="muted small">These keep you informed about your money, access and safety, so they are always sent.</p>
        <ul className="pref-always">
          {ALWAYS_ON.map((a) => (
            <li key={a.label} className="pref-row">
              <div className="row"><strong>{a.label}</strong><Badge>Always on</Badge></div>
              <p className="field-hint">{a.hint}</p>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
