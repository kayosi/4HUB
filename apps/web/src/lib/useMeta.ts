import { useEffect } from 'react';

const SITE = '4Hub Trading Lab';
function tag(selector: string, create: () => HTMLElement) {
  return document.head.querySelector<HTMLElement>(selector) ?? document.head.appendChild(create());
}
const meta = (key: 'name' | 'property', value: string) => tag(`meta[${key}="${value}"]`, () => { const m = document.createElement('meta'); m.setAttribute(key, value); return m; });

/** Per-page title, description, sharing text and canonical address for the public pages. Restored to the site defaults on leaving. */
export function useMeta(title: string | null, description: string) {
  useEffect(() => {
    const before = meta('name', 'description').getAttribute('content') ?? '';
    const full = title ? `${title} | ${SITE}` : SITE;
    document.title = full;
    meta('name', 'description').setAttribute('content', description);
    meta('property', 'og:title').setAttribute('content', full);
    meta('property', 'og:description').setAttribute('content', description);
    const link = tag('link[rel="canonical"]', () => { const l = document.createElement('link'); l.rel = 'canonical'; return l; });
    link.setAttribute('href', `${window.location.origin}${window.location.pathname}`);
    return () => { document.title = SITE; meta('name', 'description').setAttribute('content', before); link.remove(); };
  }, [title, description]);
}
