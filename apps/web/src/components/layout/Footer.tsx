import { Link } from 'react-router-dom';
import { Logo } from '../brand/Logo';
import { RISK_STATEMENT, socialLinks, supportEmail } from '../../lib/site';

const COLUMNS: { title: string; links: [string, string][] }[] = [
  { title: 'Platform', links: [['Overview', '/'], ['Signals', '/signals'], ['Markets', '/markets'], ['Track record', '/performance'], ['Journal', '/journal'], ['4HUB AI', '/ai'], ['Marketplace', '/marketplace']] },
  { title: 'Learning', links: [['Courses and resources', '/resources'], ['How it works', '/#how'], ['Questions and answers', '/#faq']] },
  { title: 'Community', links: [['Community rooms', '/rooms'], ['Membership', '/#membership'], ['Pricing', '/pricing'], ['Contact and support', '/contact']] },
  { title: 'Legal and risk', links: [['Terms of Service', '/terms'], ['Privacy Policy', '/privacy'], ['Risk Disclosure', '/risk'], ['Refunds and cancellation', '/refunds'], ['Cookie Policy', '/cookies']] },
];

export function Footer() {
  const socials = socialLinks();
  const email = supportEmail();
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-grid">
          <div className="footer-about">
            <Logo size={32} />
            <p>An integrated trading platform combining market insight, trading education, performance review and community.</p>
            {email && <p><a href={`mailto:${email}`}>{email}</a></p>}
            {socials.length > 0 && (
              <ul className="footer-social" aria-label="4Hub on social media">
                {socials.map(([name, url]) => <li key={name}><a href={url} target="_blank" rel="noopener noreferrer">{name}</a></li>)}
              </ul>
            )}
          </div>
          {COLUMNS.map((c) => (
            <nav key={c.title} aria-label={`Footer: ${c.title}`}>
              <h2 className="footer-title">{c.title}</h2>
              <ul>{c.links.map(([label, to]) => <li key={to}><Link to={to}>{label}</Link></li>)}</ul>
            </nav>
          ))}
        </div>
        <p className="risk-note">{RISK_STATEMENT} <Link to="/risk">Read the full risk disclosure</Link>.</p>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} 4Hub Trading Lab. All rights reserved.</span>
          <span className="footer-bottom-links"><Link to="/terms">Terms</Link><Link to="/privacy">Privacy</Link><Link to="/risk">Risk</Link></span>
        </div>
      </div>
    </footer>
  );
}
