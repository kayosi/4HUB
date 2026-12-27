import { useCallback, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { RoutedContent } from './RoutedContent';
import { Header } from './Header';
import { Footer } from './Footer';
import { useAuth } from '../../auth/AuthContext';
import { Spinner } from '../ui';
import { Icon } from '../ui/Icon';
import { DashboardNav } from './DashboardNav';
import UnreadBadge from '../notifications/UnreadBadge';

export function PublicLayout() {
  // A new page starts at the top (footer links would otherwise open half-way down); a #section link scrolls to its section.
  const { pathname, hash } = useLocation();
  useEffect(() => {
    const target = hash ? document.getElementById(hash.slice(1)) : null;
    if (target) target.scrollIntoView?.();
    else document.documentElement.scrollTop = 0;
  }, [pathname, hash]);
  return (
    <div className="app-root">
      <a className="skip-link" href="#main">Skip to content</a>
      <Header />
      <main id="main" className="app-main"><RoutedContent /></main>
      <Footer />
    </div>
  );
}

const COMPACT_KEY = '4hub.sidebar.compact';
const readCompact = () => { try { return localStorage.getItem(COMPACT_KEY) === '1'; } catch { return false; } };

/**
 * Shared shell for member + admin areas: top header, grouped sidebar (compact rail on tablets, optional compact mode on desktop), and an
 * off-canvas drawer on phones. The drawer is tied to the current path, so navigating anywhere closes it without an effect.
 */
export function DashboardLayout() {
  const { pathname } = useLocation();
  const [compact, setCompact] = useState(readCompact);
  const [drawerAt, setDrawerAt] = useState<string | null>(null);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const drawerOpen = drawerAt === pathname;
  const closeDrawer = useCallback(() => { setDrawerAt(null); menuBtn.current?.focus(); }, []);
  const toggleCompact = () => setCompact((c) => { try { localStorage.setItem(COMPACT_KEY, c ? '0' : '1'); } catch { /* storage unavailable: the choice just won't persist */ } return !c; });
  return (
    <div className="app-root">
      <a className="skip-link" href="#main">Skip to content</a>
      <Header />
      <div className="container dash" data-compact={compact}>
        <div className="dash-bar">
          <button type="button" className="btn btn-secondary btn-sm" ref={menuBtn} aria-expanded={drawerOpen} aria-controls="dash-sidebar" onClick={() => setDrawerAt(pathname)}>
            <Icon name="menu" size={18} /> Dashboard menu<UnreadBadge />
          </button>
        </div>
        {drawerOpen && <button type="button" className="sidebar-scrim" aria-hidden="true" tabIndex={-1} onClick={closeDrawer} />}
        <DashboardNav compact={compact} onToggleCompact={toggleCompact} drawerOpen={drawerOpen} onCloseDrawer={closeDrawer} />
        <main id="main" tabIndex={-1}><RoutedContent /></main>
      </div>
    </div>
  );
}

/** Signed-in members get the dashboard shell; visitors get the public shell. Same page either way. */
export function AdaptiveLayout() {
  const { user, loading } = useAuth();
  if (loading) return <Spinner label="Loading" />;
  return user ? <DashboardLayout /> : <PublicLayout />;
}

/**
 * Signals, marketplace, community and resources are written to sit inside the member layout's container. A visitor sees them in the public
 * layout, which supplies none, so their text touched the screen edge on a phone. This adds the same container for visitors only. (Pricing and
 * Performance bring their own container, so they are not wrapped.)
 */
export function VisitorContainer() {
  const { user } = useAuth();
  return user ? <Outlet /> : <div className="container page"><Outlet /></div>;
}
