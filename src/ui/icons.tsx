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
      <path d="M3.4 21.4C1 25.6 9 24.6 17.6 19.7S31 8.200 28.600 6.400c-1.300-1-4-.5-7.400 1" className="orbit" />
    </svg>
  );
}
