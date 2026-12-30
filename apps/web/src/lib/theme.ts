import { useSyncExternalStore } from 'react';

export type Theme = 'dark' | 'light';
const KEY = '4hub-theme';
const listeners = new Set<() => void>();

/** `public/theme.js` applies the saved choice before the page paints; this reads and changes it afterwards. */
export const currentTheme = (): Theme => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f6f7fb' : '#0a0f23');
  try { window.localStorage.setItem(KEY, theme); } catch { /* private mode: the choice lasts for this visit */ }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useTheme = () => useSyncExternalStore(subscribe, currentTheme);
