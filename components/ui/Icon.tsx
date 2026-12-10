/**
 * The portal's icons: one stroke weight, drawn inline so they take the text colour.
 * Icons are for finding your way (menus, the header, a few marks), never decoration.
 */
const PATHS: Record<string, React.ReactNode> = {
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="M5 12.5 10 17l9-10" />,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  arrowRight: <path d="M5 12h13M13 6l6 6-6 6" />,
  arrowLeft: <path d="M19 12H6M11 6l-6 6 6 6" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  chevronLeft: <path d="m15 6-6 6 6 6" />,
  calendar: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M8 3v4M16 3v4" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  home: <path d="M4 11 12 4l8 7v9H4z" />,
  insurance: <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z" />,
  payroll: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18" /></>,
  collections: <path d="M4 20V10m6 10V4m6 16v-7" />,
  compliance: <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4.5h6M8.5 11l2 2 4-4M8.5 16.5h7" /></>,
  inventory: <><path d="M3 8l9-4 9 4v12H3z" /><path d="M7 20v-7h10v7" /><path d="M7 16h10" /></>,
  leasing: <><path d="M4 20V9l8-5 8 5v11" /><path d="M10 20v-5h4v5" /><path d="M9 10.5h6" /></>,
  admin: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.8-3.6 3.5-5.5 7-5.5s6.2 1.9 7 5.5" /></>,
  more: <><circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" /></>,
  external: <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />,
  sort: <path d="M8 9l4-4 4 4M8 15l4 4 4-4" />,
  sortUp: <path d="M8 14l4-4 4 4" />,
  sortDown: <path d="M8 10l4 4 4-4" />,
  alert: <><path d="M12 8v5" /><circle cx="12" cy="16.5" r=".6" fill="currentColor" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  download: <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />,
  upload: <path d="M12 20V9m-5 5 5-5 5 5M5 4h14" />,
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  refresh: <path d="M20 11a8 8 0 1 0-2.3 5.6M20 5v6h-6" />,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></>,
  file: <><path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z" /><path d="M14 3v4h4" /></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
};

export type IconName = keyof typeof PATHS;

export default function Icon({ name, size = 16, label, strokeWidth = 1.75 }: {
  name: IconName | string; size?: number; label?: string; strokeWidth?: number;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" role={label ? 'img' : undefined}
      aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
      {PATHS[name] ?? null}
    </svg>
  );
}
