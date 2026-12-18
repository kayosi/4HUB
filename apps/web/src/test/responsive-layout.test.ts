import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Prompt 6E, updated for the grouped sidebar. jsdom does no layout, so this pins the rules a real-browser check found to be critical.
 * Visually hidden text (the "(3 unread)" label on Notifications, and every label when the sidebar is a compact rail) is position:absolute.
 * Unless something around it is a positioned box, that text is NOT clipped, lands outside the screen and makes the WHOLE PAGE scroll sideways on
 * every signed-in page. The sidebar is always positioned (sticky on desktop and tablet, fixed as a phone drawer) and each link is its own box.
 * On phones the sidebar is an off-canvas drawer, and a closed drawer must be neither visible nor focusable.
 */
const app = readFileSync(resolve(process.cwd(), 'src/styles/app.css'), 'utf8');
const exp = readFileSync(resolve(process.cwd(), 'src/styles/experience.css'), 'utf8');
const css = `${app}\n${exp}`;
/** The body of the (single) `@media (max-width: 767px)` block of experience.css. */
const mobile = (() => {
  const at = exp.indexOf('@media (max-width: 767px)');
  if (at === -1) throw new Error('phone block not found');
  let depth = 0;
  for (let i = exp.indexOf('{', at); i < exp.length; i++) {
    if (exp[i] === '{') depth++;
    if (exp[i] === '}' && --depth === 0) return exp.slice(at, i + 1);
  }
  throw new Error('unterminated phone block');
})();

describe('dashboard sidebar', () => {
  const desktop = /^\.sidebar \{([^}]*)\}/m.exec(exp)?.[1] ?? '';
  const drawer = /\.sidebar \{([^}]*)\}/.exec(mobile)?.[1] ?? '';

  it('is a positioned box on every screen, so hidden text inside it cannot widen the page', () => {
    expect(desktop).toMatch(/position:\s*sticky/);
    expect(desktop).toMatch(/top:\s*calc/); // the desktop offset under the header
    expect(drawer).toMatch(/position:\s*fixed/);
    expect(drawer).not.toMatch(/position:\s*(static|relative)/);
  });

  it('keeps each link a positioned box (labels hidden in the rail are absolutely positioned inside it)', () => {
    expect(exp).toMatch(/\.sn-link, \.sn-group-btn \{[^}]*position:\s*relative/);
  });

  it('is an off-canvas drawer on phones that is neither visible nor focusable while closed', () => {
    expect(drawer).toMatch(/transform:\s*translateX\(-100%\)/);
    expect(drawer).toMatch(/visibility:\s*hidden/);
    expect(mobile).toMatch(/\.sidebar\[data-open='true'\] \{[^}]*visibility:\s*visible/);
    expect(mobile).toMatch(/\.dash-bar \{[^}]*display:\s*block/); // the button that opens it
  });

  it('collapses to an icon rail on tablets without hiding any link', () => {
    expect(exp).toMatch(/@media \(min-width: 768px\) and \(max-width: 1023px\)/);
    expect(exp).toMatch(/\.sn-items\[hidden\] \{ display: flex; \}/); // a collapsed group still shows its icons in the rail
  });

  it('shows the drawer\'s close button only on phones (declared after .icon-btn, whose display would otherwise win)', () => {
    expect(exp.indexOf('.icon-btn.sidebar-close { display: none; }')).toBeGreaterThan(exp.indexOf('.icon-btn { display'));
    expect(mobile).toMatch(/\.icon-btn\.sidebar-close \{ display: inline-grid; \}/);
  });

  it('keeps visually hidden text absolutely positioned (the technique this protects)', () => {
    expect(css).toMatch(/\.sr-only \{[^}]*position:\s*absolute/);
  });
});

describe('page spacing', () => {
  it('`.page` sets only top and bottom padding, so `container page` keeps the container\'s side margins on a phone', () => {
    const rule = /^\.page \{([^}]*)\}/m.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/padding-block:/);
    expect(rule).not.toMatch(/padding:\s*var\(--space-\d\)\s+0/); // the old shorthand reset left and right to 0 (text touched the screen edge)
  });
});
