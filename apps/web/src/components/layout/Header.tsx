import { ThemeToggle } from './ThemeToggle';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../ui';
import { Icon } from '../ui/Icon';
import { Logo } from '../brand/Logo';
import UnreadBadge from '../notifications/UnreadBadge';

/** A bell. Decorative: the link's name comes from its text. */
const Bell = () => (
  <svg className="nav-bell-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7" /><path d="M10 20a2 2 0 0 0 4 0" />
  </svg>
);

/** The public navigation: few top-level items, with related pages grouped. Every destination is an existing route. */
const TRADING = [
  { to: '/signals', label: 'Signals' },
  { to: '/markets', label: 'Markets' },
  { to: '/performance', label: 'Track record' },
  { to: '/journal', label: 'Journal' },
];
const LEARN = [
  { to: '/resources', label: 'Resources' },
  { to: '/#how', label: 'How it works' },
  { to: '/#faq', label: 'Questions' },
];
const COMMUNITY = [
  { to: '/rooms', label: 'Community' },
  { to: '/marketplace', label: 'Marketplace' },
];

/** A dropdown that is a plain disclosure (a button that shows a list of links): works with keyboard and screen readers, closes on Escape or an outside click. */
function NavGroup({ label, items, openId, setOpenId, id }: { label: string; items: { to: string; label: string }[]; openId: string | null; setOpenId: (v: string | null) => void; id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const open = openId === id;
  const { pathname } = useLocation();
  const active = items.some((i) => pathname === i.to || pathname.startsWith(`${i.to}/`));
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpenId(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpenId(null); btn.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, setOpenId]);
  return (
    <div className="nav-group" data-open={open} data-active={active} ref={ref}>
      <button type="button" ref={btn} className="nav-group-btn" aria-expanded={open} aria-controls={`nav-${id}`} onClick={(e) => { e.stopPropagation(); setOpenId(open ? null : id); }}>
        {label}<Icon name="chevron" size={14} className="icon nav-group-chevron" />
      </button>
      <span className="nav-group-heading" aria-hidden="true">{label}</span>
      <div id={`nav-${id}`} className="nav-group-list">
        {items.map((i) => (i.to.includes('#')
          ? <Link key={i.to} to={i.to} onClick={() => setOpenId(null)}>{i.label}</Link>
          : <NavLink key={i.to} to={i.to} onClick={() => setOpenId(null)}>{i.label}</NavLink>))}
      </div>
    </div>
  );
}

export function Header() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<string | null>(null);
  const navigate = useNavigate();
  const close = () => { setOpen(false); setGroup(null); };

  return (
    <header className="site-header">
      <div className="container">
        <Logo onClick={close} />
        <button className="btn btn-ghost btn-sm menu-toggle" aria-expanded={open} aria-controls="main-nav" onClick={() => setOpen((o) => !o)}>
          {open ? 'Close' : 'Menu'}{!open && user && <UnreadBadge />}
        </button>
        <nav id="main-nav" className="nav" data-open={open} aria-label="Main" onClick={() => { setOpen(false); }}>
          <NavGroup id="trading" label="Trading" items={TRADING} openId={group} setOpenId={setGroup} />
          <NavLink to="/ai">4HUB AI</NavLink>
          <NavGroup id="learn" label="Learn" items={LEARN} openId={group} setOpenId={setGroup} />
          <NavGroup id="community" label="Community" items={COMMUNITY} openId={group} setOpenId={setGroup} />
          <NavLink to="/pricing">Pricing</NavLink>
          {user ? (
            <>
              <NavLink to="/dashboard">Dashboard</NavLink>
              {user.role === 'admin' && <NavLink to="/admin">Admin</NavLink>}
              <NavLink to="/notifications" className="nav-bell"><Bell /><span className="nav-text">Notifications</span><UnreadBadge /></NavLink>
              <NavLink to="/profile">Profile</NavLink>
              <ThemeToggle />
              <Button variant="secondary" small onClick={async () => { await logout(); navigate('/'); }}>Sign out</Button>
            </>
          ) : (
            <>
              <ThemeToggle />
              <NavLink to="/login">Sign in</NavLink>
              <Link className="btn btn-cta btn-sm" to="/register">Create account</Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
