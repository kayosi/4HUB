import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { Button, ButtonLink } from '../ui';
import UnreadBadge from '../notifications/UnreadBadge';

/** A bell. Decorative: the link's name comes from its text. */
const Bell = () => (
  <svg className="nav-bell-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7" /><path d="M10 20a2 2 0 0 0 4 0" />
  </svg>
);

export function Header() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const close = () => setOpen(false);

  return (
    <header className="site-header">
      <div className="container">
        <Link to="/" className="brand" onClick={close}>
          <span className="brand-mark" aria-hidden="true">4</span>
          <span>4HUB</span>
        </Link>
        <button className="btn btn-ghost btn-sm menu-toggle" aria-expanded={open} aria-controls="main-nav" onClick={() => setOpen((o) => !o)}>
          {open ? 'Close' : 'Menu'}{!open && user && <UnreadBadge />}
        </button>
        <nav id="main-nav" className="nav" data-open={open} aria-label="Main" onClick={close}>
          <NavLink to="/signals">Signals</NavLink>
          <NavLink to="/markets">Markets</NavLink>
          <NavLink to="/rooms">Community</NavLink>
          <NavLink to="/marketplace">Marketplace</NavLink>
          <NavLink to="/resources">Resources</NavLink>
          <NavLink to="/pricing">Pricing</NavLink>
          {user ? (
            <>
              <NavLink to="/dashboard">Dashboard</NavLink>
              {user.role === 'admin' && <NavLink to="/admin">Admin</NavLink>}
              <NavLink to="/notifications" className="nav-bell"><Bell /><span className="nav-text">Notifications</span><UnreadBadge /></NavLink>
              <NavLink to="/profile">Profile</NavLink>
              <Button variant="secondary" small onClick={async () => { await logout(); navigate('/'); }}>
                Sign out
              </Button>
            </>
          ) : (
            <>
              <NavLink to="/login">Sign in</NavLink>
              <ButtonLink to="/register" small>Create account</ButtonLink>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
