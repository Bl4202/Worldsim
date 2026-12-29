import { hash3 } from '../shared/noise.ts';

export type Rgb = [r: number, g: number, b: number];

/** A colour from lightness, strength and hue, evenly spaced to the eye (Oklch). Null when screens cannot show it. */
function fromOklch(l: number, c: number, hue: number): Rgb | null {
  const [a, b] = [c * Math.cos((hue * Math.PI) / 180), c * Math.sin((hue * Math.PI) / 180)];
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  if (linear.some((v) => v < 0 || v > 1)) return null;
  return linear.map((v) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))) as Rgb;
}

/** Colours that look like ink on a map: clear, but calm enough to read names on. Sea blues are left out. */
function inks(): { rgb: Rgb; lab: Rgb }[] {
  const out: { rgb: Rgb; lab: Rgb }[] = [];
  [[0.55, 0.085], [0.62, 0.12], [0.69, 0.075], [0.72, 0.125], [0.79, 0.1], [0.52, 0.06]].forEach(([l, c], ring) => {
    for (let k = 0; k < 28; k++) {
      const hue = (k * 360) / 28 + ring * 6;
      if (hue % 360 > 215 && hue % 360 < 262 && l > 0.6) continue;
      const rgb = fromOklch(l, c, hue);
      if (rgb) out.push({ rgb, lab: [l * 1.3, c * Math.cos((hue * Math.PI) / 180) * 1.6, c * Math.sin((hue * Math.PI) / 180) * 1.6] });
    }
  });
  return out;
}

/** Gives every nation a colour of its own, as different as possible from its neighbours' colours. */
export function nationColors(names: string[], areas: ArrayLike<number>, near: Set<number>[]): Rgb[] {
  const all = inks();
  const free = new Set(all.keys());
  const chosen = new Array<number>(names.length).fill(-1);
  const distance = (a: number, b: number) => Math.hypot(...all[a].lab.map((v, i) => v - all[b].lab[i]));
  const order = names.map((_, i) => i).sort((a, b) => areas[b] - areas[a]);
  for (const n of order) {
    if (free.size === 0) for (const k of all.keys()) free.add(k);
    const taste = hash3([...names[n]].reduce((h, c) => (h * 31 + c.codePointAt(0)!) | 0, 7), 1, 2, 3);
    let best = -1;
    let bestScore = -Infinity;
    for (const k of free) {
      let closest = 0.32;
      for (const m of near[n]) if (chosen[m] >= 0) closest = Math.min(closest, distance(k, chosen[m]));
      const score = closest + (hash3(taste, k, 5, 6) / 4294967296) * 0.06;
      if (score > bestScore) {
        bestScore = score;
        best = k;
      }
    }
    chosen[n] = best;
    free.delete(best);
  }
  return chosen.map((k) => all[k].rgb);
}

/** A colour for a nation that is born during the game: unlike its neighbours first, then unlike everyone else. */
export function freshColor(taken: readonly Rgb[], near: readonly Rgb[]): Rgb {
  const apart = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  let best = near[0] ?? taken[0];
  let bestScore = -Infinity;
  for (const { rgb } of inks()) {
    let score = Math.min(90, ...near.map((c) => apart(rgb, c)));
    score += 0.3 * Math.min(60, ...taken.map((c) => apart(rgb, c)));
    if (score > bestScore) [best, bestScore] = [rgb, score];
  }
  return best;
}
