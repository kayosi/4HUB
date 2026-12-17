import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Prompt 6E. jsdom does no layout, so this pins the one rule a real-browser check found to be critical.
 * On phones the side navigation becomes a strip that scrolls sideways. Visually hidden text inside it (the "(3 unread)" label on
 * Notifications) is position:absolute; unless the strip is itself a positioned box, that text is NOT clipped by the strip's overflow,
 * lands outside the screen and makes the WHOLE PAGE scroll sideways on every signed-in page.
 */
const css = readFileSync(resolve(process.cwd(), 'src/styles/app.css'), 'utf8');
/** Every `@media (max-width: 899px)` block of the stylesheet (there are several), concatenated. */
const mobile = (() => {
  const blocks: string[] = [];
  for (let at = css.indexOf('@media (max-width: 899px)'); at !== -1; at = css.indexOf('@media (max-width: 899px)', at + 1)) {
    let depth = 0;
    for (let i = css.indexOf('{', at); i < css.length; i++) {
      if (css[i] === '{') depth++;
      if (css[i] === '}' && --depth === 0) { blocks.push(css.slice(at, i + 1)); break; }
    }
  }
  if (!blocks.length) throw new Error('mobile block not found');
  return blocks.join('\n');
})();

describe('mobile side navigation', () => {
  const rule = /\.sidenav \{([^}]*)\}/.exec(mobile)?.[1] ?? '';

  it('scrolls inside itself and is a positioned box, so hidden text inside it cannot widen the page', () => {
    expect(rule).toMatch(/overflow-x:\s*auto/);
    expect(rule).toMatch(/position:\s*relative/);
    expect(rule).not.toMatch(/position:\s*static/);
  });

  it('is not shifted by the desktop sticky offset: `top` applies to a relative box and would slide the strip over the page heading', () => {
    expect(css).toMatch(/\.sidenav \{[^}]*position:\s*sticky;[^}]*top:\s*calc/); // the desktop rule that sets the offset
    expect(rule).toMatch(/top:\s*auto/);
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
