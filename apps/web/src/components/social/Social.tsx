import { Link } from 'react-router-dom';
import { useSocialLinks } from '../../lib/social';

const Mark = ({ path, color }: { path: string; color: string }) => (
  <span className="social-mark" style={{ background: `#${color}` }}>
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="white" d={path} /></svg>
  </span>
);
const external = { target: '_blank', rel: 'noopener noreferrer' } as const;
const label = (name: string, handle: string) => `4HUB on ${name}${handle ? ` (${handle})` : ''}`;

export function SocialIcons() {
  const { links } = useSocialLinks();
  if (links.length === 0) return null;
  return (
    <ul className="footer-social" aria-label="4HUB on social media">
      {links.map((l) => <li key={l.platform}><a href={l.url} aria-label={label(l.name, l.handle)} title={l.name} {...external}><Mark path={l.icon.path} color={l.icon.hex} /></a></li>)}
    </ul>
  );
}

/** Homepage cards: the whole card opens that account. Visitors see nothing until accounts are saved; an administrator sees where to add them. */
export function SocialSection({ isAdmin }: { isAdmin: boolean }) {
  const { links, loaded } = useSocialLinks();
  if (links.length === 0 && !(isAdmin && loaded)) return null;
  return (
    <section id="social" className="lp-section" aria-labelledby="social-title">
      <div className="container">
        <div className="lp-head lp-center">
          <p className="eyebrow">Follow 4HUB</p>
          <h2 id="social-title">Find us wherever you are</h2>
          <p className="muted lp-intro">These are the official 4HUB accounts.</p>
        </div>
        {links.length === 0
          ? <p className="card lp-center">No accounts added yet. <Link to="/admin/social">Add your social links</Link>.</p>
          : (
            <ul className="social-grid">
              {links.map((l) => (
                <li key={l.platform}>
                  <a className="social-card" href={l.url} aria-label={label(l.name, l.handle)} {...external}>
                    <Mark path={l.icon.path} color={l.icon.hex} />
                    <span><strong>{l.handle || l.name}</strong>{l.handle && <span className="muted">{l.name}</span>}<span className="small">{l.description || l.about}</span></span>
                  </a>
                </li>
              ))}
            </ul>
          )}
      </div>
    </section>
  );
}
