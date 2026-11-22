import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { NO_UNREAD, type UnreadCounts } from '../lib/notifications';

/** How often the count is refreshed while the tab is visible. There is no push channel, so this is how new notices show up. */
export const POLL_MS = 60_000;

interface Value extends UnreadCounts {
  /** Re-reads the count from the server. */
  refresh: () => Promise<void>;
  /** Use counts a response already carried (mark read, mark all, a list page) so the badge changes at once. */
  apply: (counts: UnreadCounts) => void;
}

/** Reads the count, or null if it could not be read. Failures are deliberately swallowed: a badge is never worth an error message. */
const readCounts = (): Promise<UnreadCounts | null> =>
  api<UnreadCounts>('/notifications/unread-count').then((c) => ({ unread: c.unread, byCategory: c.byCategory }), () => null);

const Ctx = createContext<Value>({ ...NO_UNREAD, refresh: async () => undefined, apply: () => undefined });
export const useNotificationCounts = () => useContext(Ctx);

/**
 * The signed-in member's unread count, shared by the navigation and the notification center.
 * A badge is a convenience, so a failed refresh keeps the last known number and never shows an error.
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  // The count is stored with the user it belongs to, so it can never be shown to someone else after an account switch.
  const [state, setState] = useState<{ userId: string | null; counts: UnreadCounts }>({ userId: null, counts: NO_UNREAD });
  const version = useRef(0);

  const refresh = useCallback(async () => {
    if (!userId) return;
    const started = version.current;
    const counts = await readCounts();
    // A newer answer (from an action) wins over a slower, older request; a failed read keeps the last known count.
    if (counts && version.current === started) setState({ userId, counts });
  }, [userId]);

  const apply = useCallback((counts: UnreadCounts) => {
    version.current += 1;
    setState({ userId, counts: { unread: counts.unread, byCategory: counts.byCategory } });
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    const load = () => {
      const started = version.current;
      void readCounts().then((counts) => { if (alive && counts && version.current === started) setState({ userId, counts }); });
    };
    load();
    const tick = () => { if (document.visibilityState === 'visible') load(); };
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', tick); window.removeEventListener('focus', tick); };
  }, [userId]);

  const counts = state.userId === userId ? state.counts : NO_UNREAD;
  const value = useMemo(() => ({ ...counts, refresh, apply }), [counts, refresh, apply]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
