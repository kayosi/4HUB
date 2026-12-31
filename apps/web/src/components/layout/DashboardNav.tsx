import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { Icon } from '../ui/Icon';
import { Logo } from '../brand/Logo';
import UnreadBadge from '../notifications/UnreadBadge';
import { STATE_LABEL, useAcademyStatus, type AcademyStatus } from '../../lib/academy';
import { ACCOUNT_ITEMS, TOP_ITEMS, UPGRADE_ITEM, activeItem, visibleGroups, type NavItem } from './navConfig';

const COLLAPSED_KEY = '4hub.sidebar.collapsed';
/** Which groups the person folded away. Persisted because the sidebar is remounted when moving between the overview and the other pages. */
const readCollapsed = (): ReadonlySet<string> => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch { return new Set(); }
};
const writeCollapsed = (set: ReadonlySet<string>) => { try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...set])); } catch { /* storage unavailable: it just won't persist */ } };

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';

function Item({ item, onNavigate, academy }: { item: NavItem; onNavigate?: () => void; academy?: AcademyStatus | null }) {
  const status = item.academy && academy ? academy[item.academy] : undefined;
  return (
    <NavLink to={item.to} end={item.end} title={status?.reason ?? item.hint ?? item.label} className="sn-link" onClick={onNavigate}>
      <Icon name={item.icon} />
      <span className="sn-label">{item.label}</span>
      {status && <> <span className="sn-label sn-state">{STATE_LABEL[status.state]}</span></>}
      {item.badge === 'unread' && <UnreadBadge />}
      {item.badge === 'premium' && <> <span className="badge badge-premium sn-premium">Premium</span></>}
    </NavLink>
  );
}

interface Props {
  compact: boolean;
  onToggleCompact: () => void;
  /** Mobile drawer. */
  drawerOpen: boolean;
  onCloseDrawer: () => void;
}

export function DashboardNav({ compact, onToggleCompact, drawerOpen, onCloseDrawer }: Props) {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // Groups start expanded. A group the person collapses stays collapsed as they move around, except that arriving on a page inside it opens it
  // (so the active item is never hidden). Toggling the group that holds the current page is honoured for that page. Derived from the path: no effect.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(readCollapsed);
  const [forPage, setForPage] = useState<{ path: string; open: Record<string, boolean> }>({ path: pathname, open: {} });
  const [accountAt, setAccountAt] = useState<string | null>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const academy = useAcademyStatus(pathname);

  useEffect(() => {
    if (!drawerOpen) return;
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseDrawer(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawerOpen, onCloseDrawer]);

  if (!user) return null;
  const groups = visibleGroups(user.role);
  const choices = forPage.path === pathname ? forPage.open : {};
  const isOpen = (id: string, items: NavItem[]) => choices[id] ?? (!collapsed.has(id) || items.some((i) => activeItem(pathname, [i]) !== undefined));
  const toggle = (id: string, items: NavItem[]) => {
    const next = !isOpen(id, items);
    setForPage({ path: pathname, open: { ...choices, [id]: next } });
    const n = new Set(collapsed);
    if (next) n.delete(id); else n.add(id);
    writeCollapsed(n);
    setCollapsed(n);
  };

  const accountItems = user.access.premium ? ACCOUNT_ITEMS : [...ACCOUNT_ITEMS, UPGRADE_ITEM];
  const accountOpen = accountAt === pathname;
  const status = user.role === 'admin' ? 'Admin' : user.role === 'moderator' ? 'Moderator' : user.access.premium ? 'Premium' : 'Free';
  const signOut = async () => { await logout(); navigate('/'); };

  return (
    <aside id="dash-sidebar" className="sidebar" data-open={drawerOpen} aria-label="Dashboard sidebar">
      <div className="sidebar-head">
        <span className="sidebar-title">Dashboard</span>
        <span className="sidebar-logo"><Logo size={30} onClick={onCloseDrawer} /></span>
        <button type="button" className="icon-btn sidebar-close" ref={closeBtn} onClick={onCloseDrawer} aria-label="Close dashboard menu"><Icon name="close" /></button>
        <button type="button" className="icon-btn sidebar-collapse" onClick={onToggleCompact} aria-pressed={compact} aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'} title={compact ? 'Expand sidebar' : 'Collapse sidebar'}>
          <Icon name="panel" />
        </button>
      </div>

      <nav className="sidenav" aria-label="Dashboard">
        <ul className="sn-list">
          {TOP_ITEMS.map((i) => <li key={i.to}><Item item={i} onNavigate={onCloseDrawer} /></li>)}
        </ul>
        {groups.map((g) => {
          const open = isOpen(g.id, g.items);
          return (
            <div key={g.id} className="sn-group" data-open={open}>
              <button type="button" className="sn-group-btn" aria-expanded={open} aria-controls={`sn-${g.id}`} onClick={() => toggle(g.id, g.items)} title={g.label}>
                <Icon name={g.icon} className="icon sn-group-icon" />
                <span className="sn-label">{g.label}</span>
                <Icon name="chevron" size={16} className="icon sn-chevron" />
              </button>
              <ul id={`sn-${g.id}`} className="sn-list sn-items" hidden={!open}>
                {g.items.map((i) => <li key={i.to}><Item item={i.to === '/academy' ? { ...i, end: !pathname.startsWith('/academy/lessons/') } : i} academy={academy} onNavigate={onCloseDrawer} /></li>)}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="account" data-open={accountOpen}>
        {accountOpen && (
          <ul id="account-menu" className="sn-list account-menu" aria-label="Account">
            {accountItems.map((i) => <li key={i.to}><Item item={i} onNavigate={onCloseDrawer} /></li>)}
            <li>
              <button type="button" className="sn-link sn-button" onClick={signOut}><Icon name="logout" /><span className="sn-label">Sign out</span></button>
            </li>
          </ul>
        )}
        <button type="button" className="account-btn" aria-expanded={accountOpen} aria-controls="account-menu" onClick={() => setAccountAt(accountOpen ? null : pathname)} title="Account and settings">
          <span className="avatar" aria-hidden="true">{initials(user.displayName)}</span>
          <span className="account-text sn-label">
            <span className="account-name">{user.displayName}</span>
            <span className="account-status">{status} member</span>
          </span>
          <Icon name="chevron" size={16} className="icon sn-chevron" />
          <span className="sr-only">Account menu</span>
        </button>
      </div>
    </aside>
  );
}
