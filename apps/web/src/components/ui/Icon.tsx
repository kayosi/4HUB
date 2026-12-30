/**
 * Small inline icon set. The project has no icon library and this task adds no dependency, so each icon is a stroke path on a 24x24 grid.
 * Icons are decorative (aria-hidden): the control that contains one always has its own text or aria-label.
 */
const circ = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

const PATHS = {
  eye: ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z', circ(12, 12, 3)],
  eyeOff: ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z', circ(12, 12, 3), 'M3 3l18 18'],
  spark: ['M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z', 'M19 16v5', 'M16.5 18.5h5'],
  sun: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M12 2v2', 'M12 20v2', 'M2 12h2', 'M20 12h2', 'M4.9 4.9l1.4 1.4', 'M17.7 17.7l1.4 1.4', 'M19.1 4.9l-1.4 1.4', 'M6.3 17.7l-1.4 1.4'],
  moon: ['M20 14.5A8 8 0 0 1 9.500 4a8 8 0 1 0 10.500 10.500z'],
  home: ['M3 11l9-8 9 8', 'M5 10v10h14V10'],
  signals: ['M3 17l6-6 4 4 8-8', 'M15 7h6v6'],
  chart: ['M5 20V10', 'M12 20V4', 'M19 20v-7'],
  trophy: ['M8 21h8', 'M12 17v4', 'M7 4h10v5a5 5 0 0 1-10 0z', 'M17 5h3v2a3 3 0 0 1-3 3', 'M7 5H4v2a3 3 0 0 0 3 3'],
  bookmark: ['M6 3h12v18l-6-4-6 4z'],
  book: ['M4 19V5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2', 'M4 19a2 2 0 0 0 2 2h13'],
  play: ['M6 4l14 8-14 8z'],
  chat: ['M21 12a8 8 0 0 1-11.5 7.2L4 21l1.8-5.3A8 8 0 1 1 21 12z'],
  bell: ['M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7', 'M10 20a2 2 0 0 0 4 0'],
  store: ['M6 7h12l1 13H5z', 'M9 7a3 3 0 0 1 6 0'],
  box: ['M21 8l-9-5-9 5v8l9 5 9-5z', 'M3 8l9 5 9-5', 'M12 13v8'],
  key: ['M21 2l-2 2', 'M15.5 7.5l3 3L22 7l-3-3', 'M15.5 7.5L11.4 11.6', circ(7.5, 15.5, 4.5)],
  user: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', circ(12, 7, 4)],
  users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', circ(9, 7, 4), 'M22 21v-2a4 4 0 0 0-3-3.9', 'M16 3.1a4 4 0 0 1 0 7.8'],
  sliders: ['M4 6h9', 'M17 6h3', 'M4 12h3', 'M11 12h9', 'M4 18h11', 'M19 18h1', circ(15, 6, 2), circ(9, 12, 2), circ(17, 18, 2)],
  card: ['M3 6h18v12H3z', 'M3 10h18'],
  shield: ['M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'],
  flag: ['M5 21V4h12l-2 4 2 4H5'],
  list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
  lock: ['M6 11h12v9H6z', 'M8 11V8a4 4 0 0 1 8 0v3'],
  chevron: ['M6 9l6 6 6-6'],
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  logout: ['M9 21H5V3h4', 'M16 17l5-5-5-5', 'M21 12H9'],
  panel: ['M3 4h18v16H3z', 'M9 4v16'],
  check: ['M5 12l5 5L20 7'],
  arrow: ['M5 12h14', 'M13 6l6 6-6 6'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v6H4V6h6'],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={className ?? 'icon'} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {PATHS[name].map((d) => <path key={d} d={d} />)}
    </svg>
  );
}
