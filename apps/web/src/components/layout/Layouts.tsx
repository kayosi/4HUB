import { NavLink, Outlet } from 'react-router-dom';
import { RoutedContent } from './RoutedContent';
import { Header } from './Header';
import { Footer } from './Footer';
import { useAuth } from '../../auth/AuthContext';
import { Spinner } from '../ui';
import { isStaff } from '../../lib/roles';
import UnreadBadge from '../notifications/UnreadBadge';

export function PublicLayout() {
  return (
    <div className="app-root">
      <a className="skip-link" href="#main">Skip to content</a>
      <Header />
      <main id="main" className="app-main"><RoutedContent /></main>
      <Footer />
    </div>
  );
}

/** Shared shell for member + admin areas: top header, side nav (becomes a scrollable tab bar on small screens). */
export function DashboardLayout() {
  const { user } = useAuth();
  return (
    <div className="app-root">
      <a className="skip-link" href="#main">Skip to content</a>
      <Header />
      <div className="container dash">
        <nav className="sidenav" aria-label="Dashboard">
          <span className="sidenav-label">Member</span>
          <NavLink to="/dashboard" end>Overview</NavLink>
          <NavLink to="/signals">Signals</NavLink>
          <NavLink to="/rooms">Community</NavLink>
          <NavLink to="/marketplace">Marketplace</NavLink>
          <NavLink to="/resources">Resources</NavLink>
          <NavLink to="/notifications">Notifications<UnreadBadge /></NavLink>
          <NavLink to="/saved">Saved</NavLink>
          <NavLink to="/profile">Profile</NavLink>
          <NavLink to="/settings">Settings</NavLink>
          <NavLink to="/billing">Billing</NavLink>
          {!user?.access.premium && <NavLink to="/pricing">Upgrade</NavLink>}
          {user && isStaff(user.role) && (
            <>
              <span className="sidenav-label">Staff</span>
              <NavLink to="/staff/moderation">Moderation</NavLink>
              <NavLink to="/staff/rooms">Manage rooms</NavLink>
            </>
          )}
          {user?.role === 'admin' && (
            <>
              <span className="sidenav-label">Admin</span>
              <NavLink to="/admin" end>Admin dashboard</NavLink>
              <NavLink to="/admin/analytics">Analytics</NavLink>
              <NavLink to="/admin/users">Users</NavLink>
              <NavLink to="/admin/subscriptions">Subscriptions</NavLink>
              <NavLink to="/admin/purchases">Purchases</NavLink>
              <NavLink to="/admin/announcements">Announcements</NavLink>
              <NavLink to="/admin/audit">Audit log</NavLink>
              <NavLink to="/admin/signals/new">Post signal</NavLink>
              <NavLink to="/admin/billing">Revenue &amp; billing</NavLink>
              <NavLink to="/admin/plans">Plans</NavLink>
              <NavLink to="/admin/marketplace">Marketplace listings</NavLink>
            </>
          )}
        </nav>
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
