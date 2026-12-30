import { setTheme, useTheme } from '../../lib/theme';
import { Icon } from '../ui/Icon';

export function ThemeToggle() {
  const next = useTheme() === 'dark' ? 'light' : 'dark';
  const label = `Switch to ${next} mode`;
  return (
    <button type="button" className="theme-toggle" aria-label={label} title={label} onClick={(e) => { e.stopPropagation(); setTheme(next); }}>
      <Icon name={next === 'light' ? 'sun' : 'moon'} size={18} />
    </button>
  );
}
