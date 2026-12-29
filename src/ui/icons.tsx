import type { ReactNode } from 'react';

const ICONS = {
  globe: <><circle cx="8" cy="8" r="6" /><path d="M2 8h12M8 2c2.4 2 2.4 10 0 12M8 2c-2.4 2-2.4 10 0 12" /></>,
  cursor: <path d="M3 2.5 12.5 7 8.5 8.6 7 12.7z" />,
  ruler: <path d="m2 11 9-9 3 3-9 9zM5 8l1.4 1.4M7.2 5.8l1.4 1.4M9.4 3.6 10.8 5" />,
  eye: <><path d="M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="1.9" /></>,
  eyeOff: <path d="M2 2l12 12M6.3 4.1A6 6 0 0 1 8 3.8c4 0 6.5 4.2 6.5 4.2a11 11 0 0 1-2 2.4M4 5.2A11 11 0 0 0 1.5 8S4 12.2 8 12.2a6 6 0 0 0 2.6-.6" />,
  equator: <><circle cx="8" cy="8" r="6" /><path d="M2 8h12" /></>,
  tropics: <><circle cx="8" cy="8" r="6" /><path d="M2.6 5.6h10.8M2.6 10.4h10.8" /></>,
  polar: <><circle cx="8" cy="8" r="6" /><path d="M4.6 3.2h6.8M4.6 12.8h6.8" /></>,
  grid: <><circle cx="8" cy="8" r="6" /><path d="M2 8h12M3 5h10M3 11h10M8 2v12M8 2c-3.6 2.8-3.6 9.2 0 12M8 2c3.6 2.8 3.6 9.2 0 12" /></>,
  folder: <path d="M2 12.5v-9h4l1.5 1.8H14v7.2z" />,
  picture: <><rect x="2" y="3" width="12" height="10" rx="1" /><path d="m2.5 11.5 3.3-3.4 2.4 2.3 2-1.9 3.3 3M10.6 6.2h.1" /></>,
  expand: <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />,
  home: <path d="m2 8 6-5.5L14 8M4 7v6.2h8V7" />,
  play: <path d="M4.5 3v10l8-5z" />,
  pause: <path d="M5.5 3v10M10.5 3v10" />,
  pin: <><path d="M8 14s4.6-4.3 4.6-7.6A4.6 4.6 0 0 0 8 1.8a4.6 4.6 0 0 0-4.6 4.6C3.4 9.7 8 14 8 14z" /><circle cx="8" cy="6.4" r="1.6" /></>,
  check: <path d="m3 8.5 3.2 3.2L13 4.8" />,
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  chevron: <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />,
  layers: <path d="m8 2 6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3" />,
  file: <path d="M4 1.8h5L12.5 5v9.2H4zM9 1.8V5h3.5" />,
  left: <path d="M10 3.5 5.5 8l4.5 4.5" />,
  right: <path d="M6 3.5 10.5 8 6 12.5" />,
  sliders: <path d="M2 4.5h7M12 4.5h2M2 11.5h2M7 11.5h7M9 2.8v3.4h3V2.8zM4 9.8v3.4h3V9.8z" />,
  search: <><circle cx="7" cy="7" r="4.3" /><path d="m10.3 10.3 3.7 3.7" /></>,
  star: <path d="m8 1.8 1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" />,
  city: <path d="M2 13.5h12M3.5 13.5V6.5h4v7M7.5 13.5V2.5h5v11M9.3 5h1.4M9.3 7.5h1.4M9.3 10h1.4M5 8.8h1M5 11h1" />,
  water: <path d="M1.5 6c2-2 3-2 4.5 0s2.5 2 4.5 0 2.5-1.5 4 0M1.5 10.5c2-2 3-2 4.5 0s2.5 2 4.5 0 2.5-1.5 4 0" />,

  // Map modes
  political: <path d="M4 14V2.5M4 3h8.5l-2 3 2 3H4" />,
  states: <path d="M2.5 3.5 6 2.5 10 4l3.5-1v9.5L10 13.5 6 12l-3.5 1zM6 2.5V12M10 4v9.5M2.5 8 6 7l4 2 3.5-1.5" />,
  government: <path d="M2.5 6 8 2.5 13.5 6zM3.7 6v6M6.6 6v6M9.4 6v6M12.3 6v6M2 13.5h12" />,
  population: <><circle cx="6" cy="5.3" r="2.3" /><path d="M1.8 13.2c0-2.7 1.9-4.2 4.2-4.2s4.2 1.5 4.2 4.2M10.3 3.2a2.3 2.3 0 0 1 0 4.3M11.8 9.3c1.5.5 2.4 1.9 2.4 3.9" /></>,
  wealth: <><ellipse cx="8" cy="4.5" rx="5" ry="2" /><path d="M3 4.5V8c0 1.1 2.2 2 5 2s5-.9 5-2V4.5M3 8v3.5c0 1.1 2.2 2 5 2s5-.9 5-2V8" /></>,
  industry: <path d="M2 13.5V7l3.5 2.5V7L9 9.5V2.5h3l.8 11M1.5 13.5h13" />,
  resources: <path d="M2.8 13.3 9.5 6.6M5.3 3c4.2-.8 8.5 3.5 7.7 7.7M8.3 5.4l2.3 2.3" />,
  terrain: <path d="m1.5 13 4.5-8 3 5 2-3 3.5 6z" />,
  natural: <path d="M4 12C3 6 7 3 13.5 2.5 13.5 9 10.5 13 4 12zM2.5 14c1.5-4 4-6.5 7-8" />,
  elevation: <><ellipse cx="8" cy="8" rx="6.3" ry="5.2" /><ellipse cx="7.5" cy="7.5" rx="3.9" ry="3" /><ellipse cx="7" cy="7.2" rx="1.4" ry="1" /></>,
  plates: <><circle cx="8" cy="8" r="6" /><path d="M9.5 2.2 7.5 6l2.5 2-3 2.5 1 3.5M2.2 7.5 7.5 6" /></>,

  // Buildings
  civilian: <path d="M2 13.5V7l3.5 2.5V7L9 9.5V2.5h3l.8 11M1.5 13.5h13" />,
  military: <path d="M5.3 13.5V7.5C5.3 4.8 6.8 3 8 1.8c1.2 1.2 2.7 3 2.7 5.7v6zM5.3 10.7h5.4M4.3 13.5h7.4" />,
  dockyards: <><circle cx="8" cy="3.4" r="1.5" /><path d="M8 4.9v8.6M5.3 7.3h5.4M2.5 9c.5 3 2.8 4.5 5.5 4.5s5-1.5 5.5-4.5" /></>,
  road: <path d="M6 2.5 3 13.5M10 2.5l3 11M8 3v1.8M8 7.2V9M8 11.4v1.8" />,

  // Raw materials
  steel: <path d="M4 3h8v2.2H9.5v5.6H12V13H4v-2.2h2.5V5.2H4z" />,
  coal: <path d="M4 12.5 2.3 8.8 5 4.3 9 3l4.2 2.5.5 4-3 3.5zM5 4.3l3.2 3.2 5-2M8.2 7.5 7 12.8" />,
  oil: <path d="M8 1.8s4.5 5 4.5 8a4.5 4.5 0 0 1-9 0c0-3 4.5-8 4.5-8z" />,
  aluminium: <path d="M4.7 4.5h6.6L14 11.5H2zM4.7 4.5 6.2 8h3.6l1.5-3.5M6.2 8 5 11.5M9.8 8l1.2 3.5" />,
  rubber: <><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="2.7" /></>,
  tungsten: <path d="M6 11.5h4M6.6 13.7h2.8M6 11.5C6 9.5 4 9 4 6.2a4 4 0 0 1 8 0c0 2.8-2 3.3-2 5.3M6.6 6.3 8 8l1.4-1.7" />,
  chromium: <><path d="M5 2.8h6L14 8l-3 5.2H5L2 8z" /><circle cx="8" cy="8" r="2.4" /></>,
  copper: <path d="M2 8c0-4 3-4 3 0s3 4 3 0 3-4 3 0 3 4 3 0" />,
  gold: <path d="M5.7 3.5h4.6L11.5 7h-7zM2.7 9h4.6l1.2 3.5h-7zM8.7 9h4.6l1.2 3.5h-6" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 14 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

/** Our own mark: a globe crossed by an orbit. */
export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="9.5" />
      <path d="M6.5 16h19M16 6.5c4.4 3.6 4.4 15.4 0 19M16 6.5c-4.4 3.6-4.4 15.4 0 19" />
      <path d="M3.4 21.4C1 25.6 9 24.6 17.6 19.7S31 8.2 28.6 6.4c-1.3-1-4-.5-7.4 1" className="orbit" />
    </svg>
  );
}
