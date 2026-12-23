import { Link } from 'react-router-dom';
import { BRAND_NAME, Logo } from '../brand/Logo';

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container">
        <span className="footer-brand"><Logo size={26} /><span className="muted small">© {new Date().getFullYear()} {BRAND_NAME}</span></span>
        <nav className="footer-links" aria-label="Footer">
          <Link to="/performance">Track record</Link>
          <Link to="/pricing">Pricing</Link>
          <Link to="/login">Sign in</Link>
          <Link to="/register">Register</Link>
        </nav>
        <p className="risk-note">
          Trading involves risk. Content on 4Hub Trading Lab is for education and information only and is not financial advice.
        </p>
      </div>
    </footer>
  );
}
