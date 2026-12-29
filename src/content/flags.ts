import { Rng } from '../shared/rng.ts';
import { type Family, familyOf } from './governments.ts';

type Rgb = readonly [r: number, g: number, b: number];

/** One coloured shape, in a field of 30 by 20. */
export interface FlagShape {
  d: string;
  fill: string;
}

export const FLAG_WIDTH = 30;
export const FLAG_HEIGHT = 20;

const LIGHT_INKS = ['#f5f2e8', '#f5f2e8', '#f2c53d', '#f2dfae'];
const DARK_INKS = ['#1c1d24', '#22407f', '#8f1f2b', '#175c3c', '#4d2a63', '#7a3b1a', '#14626b'];

const rect = (x: number, y: number, w: number, h: number) => `M${x} ${y}h${w}v${h}h${-w}z`;
const disc = (x: number, y: number, r: number, way = 0) => `M${x - r} ${y}a${r} ${r} 0 1 ${way} ${2 * r} 0a${r} ${r} 0 1 ${way} ${-2 * r} 0z`;
const round = (v: number) => Math.round(v * 100) / 100;

function polygon(x: number, y: number, points: number, outer: number, inner: number, turn = -90): string {
  let d = '';
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = ((turn + (i * 180) / points) * Math.PI) / 180;
    d += `${i === 0 ? 'M' : 'L'}${round(x + r * Math.cos(a))} ${round(y + r * Math.sin(a))}`;
  }
  return `${d}z`;
}
const star = (x: number, y: number, r: number, points = 5) => polygon(x, y, points, r, r * (points === 5 ? 0.4 : 0.55));

/** Draws a crescent as one outer and one inner arc, so no second colour is needed. */
const crescent = (x: number, y: number, r: number) =>
  `M${round(x + r * 0.5)} ${round(y - r * 0.87)}A${r} ${r} 0 1 0 ${round(x + r * 0.5)} ${round(y + r * 0.87)}A${round(r * 0.78)} ${round(r * 0.78)} 0 1 1 ${round(x + r * 0.5)} ${round(y - r * 0.87)}z`;
const crown = (x: number, y: number, r: number) =>
  `M${x - r} ${y + r * 0.7}h${2 * r}v${-r * 0.28}h${-2 * r}zM${x - r} ${y + r * 0.28}L${x - r * 1.1} ${y - r * 0.6}L${x - r * 0.48} ${y - r * 0.1}L${x} ${y - r * 0.85}L${x + r * 0.48} ${y - r * 0.1}L${x + r * 1.1} ${y - r * 0.6}L${x + r} ${y + r * 0.28}z`;
const tower = (x: number, y: number, r: number) =>
  `M${x - r * 0.75} ${y + r}v${-r * 1.2}h${-r * 0.15}v${-r * 0.8}h${r * 0.4}v${r * 0.35}h${r * 0.3}v${-r * 0.35}h${r * 0.4}v${r * 0.35}h${r * 0.3}v${-r * 0.35}h${r * 0.4}v${r * 0.8}h${-r * 0.15}v${r * 1.2}z`;
const peaks = (x: number, y: number, r: number) =>
  `M${x - r * 1.25} ${y + r * 0.75}L${x - r * 0.35} ${y - r * 0.8}L${x + r * 0.12} ${y}L${x + r * 0.5} ${y - r * 0.4}L${x + r * 1.25} ${y + r * 0.75}z`;
/** The inner circle runs the other way round, which makes it a hole. */
const ring = (x: number, y: number, r: number) => disc(x, y, r) + disc(x, y, r * 0.66, 1);
const manyStars = (x: number, y: number, r: number, n: number) =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 2 * Math.PI - Math.PI / 2;
    return star(round(x + r * 0.78 * Math.cos(a)), round(y + r * 0.78 * Math.sin(a)), r * 0.3);
  }).join('');
const twoSwords = (x: number, y: number, r: number) =>
  [1, -1].map((s) => {
    const p = (u: number, v: number) => `${round(x + s * (u - v) * 0.707)} ${round(y - (u + v) * 0.707)}`;
    return `M${p(r, 0)}L${p(r * 0.8, r * 0.12)}L${p(-r * 0.55, r * 0.12)}L${p(-r * 0.55, r * 0.42)}L${p(-r * 0.72, r * 0.42)}L${p(-r * 0.72, r * 0.1)}L${p(-r * 1.1, r * 0.1)}L${p(-r * 1.1, -r * 0.1)}L${p(-r * 0.72, -r * 0.1)}L${p(-r * 0.72, -r * 0.42)}L${p(-r * 0.55, -r * 0.42)}L${p(-r * 0.55, -r * 0.12)}L${p(r * 0.8, -r * 0.12)}z`;
  }).join('');

type Emblem = (x: number, y: number, r: number, rng: Rng) => string;
const EMBLEMS: Record<string, Emblem> = {
  star: (x, y, r) => star(x, y, r * 1.1),
  spark: (x, y, r, rng) => star(x, y, r * 1.1, rng.pick([7, 8])),
  sun: (x, y, r, rng) => polygon(x, y, rng.pick([10, 12, 16]), r * 1.12, r * 0.72),
  disc: (x, y, r) => disc(x, y, r * 0.9),
  ring: (x, y, r) => ring(x, y, r),
  diamond: (x, y, r) => polygon(x, y, 2, r * 1.15, r * 0.75),
  crescent: (x, y, r) => crescent(x, y, r),
  crown: (x, y, r) => crown(x, y, r * 0.95),
  tower: (x, y, r) => tower(x, y, r * 0.95),
  peaks: (x, y, r) => peaks(x, y, r),
  stars: (x, y, r, rng) => manyStars(x, y, r * 1.15, rng.pick([5, 6, 7, 8])),
  swords: (x, y, r) => twoSwords(x, y, r * 0.95),
};
const EMBLEMS_OF: Record<Family, string[]> = {
  republic: ['star', 'sun', 'peaks', 'disc', 'tower', 'spark'],
  union: ['stars', 'stars', 'ring', 'star', 'spark', 'diamond'],
  crown: ['crown', 'crown', 'swords', 'sun', 'tower', 'diamond'],
  noble: ['crown', 'tower', 'swords', 'diamond', 'peaks', 'spark'],
  steppe: ['crescent', 'sun', 'swords', 'disc', 'spark', 'crescent'],
};

/** Colours of one flag: the nation's own, a partner that stands out against it, and an accent. */
interface Inks {
  main: string;
  partner: string;
  accent: string;
}
type Layout = (c: Inks, emblem: (x: number, y: number, r: number, fill: string) => FlagShape, rng: Rng) => FlagShape[];

const field = (fill: string): FlagShape => ({ d: rect(0, 0, 30, 20), fill });
const LAYOUTS: Record<string, Layout> = {
  rows: (c, e, rng) => {
    const plain = rng.chance(0.45);
    return [field(c.partner), { d: rect(0, 0, 30, 6.67), fill: c.main }, { d: rect(0, 13.33, 30, 6.67), fill: plain ? c.accent : c.main }, ...(plain ? [] : [e(15, 10, 2.9, c.accent)])];
  },
  columns: (c, e, rng) => {
    const plain = rng.chance(0.45);
    return [field(c.partner), { d: rect(0, 0, 10, 20), fill: c.main }, { d: rect(20, 0, 10, 20), fill: plain ? c.accent : c.main }, ...(plain ? [] : [e(15, 10, 4, c.accent)])];
  },
  halves: (c, e) => [field(c.main), { d: rect(0, 10, 30, 10), fill: c.partner }, { d: 'M0 0L13 10L0 20z', fill: c.accent }, e(4.6, 10, 2.8, c.partner)],
  cross: (c, _, rng) => {
    const thin = rng.chance(0.6);
    return [
      field(c.main), { d: rect(8, 0, 5, 20) + rect(0, 7.5, 30, 5), fill: c.partner },
      ...(thin ? [{ d: rect(9.5, 0, 2, 20) + rect(0, 9, 30, 2), fill: c.accent }] : []),
    ];
  },
  saltire: (c, e, rng) => [
    field(c.main), { d: 'M0 0h4L15 7.3L26 0h4v2.700L19 10l11 7.300V20h-4L15 12.700L4 20H0v-2.700L11 10L0 2.700z', fill: c.partner },
    ...(rng.chance(0.4) ? [{ d: disc(15, 10, 5), fill: c.partner }, e(15, 10, 3.2, c.main)] : []),
  ],
  wedge: (c, e) => [field(c.main), { d: rect(0, 6.67, 30, 6.67), fill: c.partner }, { d: 'M0 0L14 10L0 20z', fill: c.accent }, e(4.8, 10, 2.7, c.partner)],
  canton: (c, e) => [
    field(c.partner), ...[0, 2, 4].map((i) => ({ d: rect(0, i * 4, 30, 4), fill: c.main })), { d: rect(0, 0, 13, 12), fill: c.accent }, e(6.5, 6, 3.7, c.partner),
  ],
  emblem: (c, e) => [field(c.main), e(15, 10, 5.8, c.partner)],
  banner: (c, e) => [field(c.main), { d: rect(0, 0, 9, 20), fill: c.partner }, e(19.5, 10, 5, c.partner)],
  frame: (c, e) => [field(c.partner), { d: rect(2.6, 2.6, 24.8, 14.8), fill: c.main }, e(15, 10, 4.6, c.partner)],
  quarters: (c, e) => [field(c.main), { d: rect(15, 0, 15, 10) + rect(0, 10, 15, 10), fill: c.partner }, e(7.5, 5, 3, c.partner), e(22.5, 15, 3, c.partner)],
  bend: (c, e) => [field(c.main), { d: 'M0 20v-7L19.5 0H30v7L10.5 20z', fill: c.partner }, e(15, 10, 3.5, c.main)],
  teeth: (c, e) => [field(c.main), { d: 'M0 0h8l3.5 2L8 4l3.5 2L8 8l3.5 2L8 12l3.5 2L8 16l3.5 2L8 20H0z', fill: c.partner }, e(20.5, 10, 4.6, c.partner)],
  fimbria: (c, e) => [field(c.main), { d: rect(0, 5, 30, 1.6) + rect(0, 13.4, 30, 1.6), fill: c.partner }, e(15, 10, 2.9, c.partner)],
};
const LAYOUTS_OF: Record<Family, string[]> = {
  republic: ['rows', 'rows', 'columns', 'columns', 'halves', 'wedge', 'canton', 'bend'],
  union: ['canton', 'canton', 'emblem', 'halves', 'quarters', 'fimbria', 'saltire'],
  crown: ['cross', 'emblem', 'banner', 'quarters', 'frame', 'saltire', 'rows'],
  noble: ['quarters', 'banner', 'cross', 'bend', 'teeth', 'frame', 'saltire'],
  steppe: ['emblem', 'teeth', 'banner', 'fimbria', 'frame', 'halves', 'emblem'],
};

const luminance = ([r, g, b]: Rgb) => (0.3 * r + 0.55 * g + 0.15 * b) / 255;
const hex = (rgb: Rgb) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
const parse = (text: string): Rgb => [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16)) as unknown as Rgb;
const apart = (a: Rgb, b: Rgb) => Math.hypot(...a.map((v, i) => v - b[i]));

/** Flags are dyed cloth, so they are stronger than the pale colours of the map. */
function dye(color: Rgb): Rgb {
  const grey = luminance(color) * 255;
  const strong = color.map((v) => grey + (v - grey) * 1.7) as unknown as Rgb;
  const target = grey > 160 ? 0.92 : 0.76;
  return strong.map((v) => Math.max(0, Math.min(255, v * target))) as unknown as Rgb;
}

/** A flag that always comes out the same for the same nation. Its main colour is the nation's colour on the map. */
export function designFlag(name: string, color: Rgb, government: string): FlagShape[] {
  const rng = new Rng(`flag of ${name}`);
  const family = familyOf(government);
  const main = dye(color);
  const dark = luminance(main) < 0.56;
  const farFrom = (inks: readonly string[], others: Rgb[], least: number) => {
    const good = inks.filter((ink) => others.every((o) => apart(parse(ink), o) > least));
    return rng.pick(good.length > 0 ? good : inks);
  };
  const partner = farFrom(dark ? LIGHT_INKS : DARK_INKS, [main], 150);
  const accent = farFrom(dark ? DARK_INKS : LIGHT_INKS, [main, parse(partner)], 95);
  const drawEmblem = EMBLEMS[rng.pick(EMBLEMS_OF[family])];
  const layout = LAYOUTS[rng.pick(LAYOUTS_OF[family])];
  return layout({ main: hex(main), partner, accent }, (x, y, r, fill) => ({ d: drawEmblem(x, y, r, rng), fill }), rng);
}
