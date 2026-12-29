/** Colours shared by the map shader, the legend and the layer pictures. */
export type Stop = readonly [km: number, color: string];

export const LAND_STOPS: readonly Stop[] = [
  [0, '#5f8f5a'],
  [0.2, '#8dab68'],
  [0.5, '#c2c47f'],
  [1, '#d8c489'],
  [2, '#c09a63'],
  [3.5, '#97704e'],
  [5, '#8c7a72'],
  [6.5, '#c9c6c8'],
  [8.5, '#ffffff'],
];

export const SEA_STOPS: readonly Stop[] = [
  [0, '#a9d3dc'],
  [-0.2, '#7fb8cf'],
  [-1, '#5795bd'],
  [-3, '#3c74a3'],
  [-5, '#2a5785'],
  [-8, '#193a62'],
  [-11, '#0e2444'],
];

/** Sea colours of the natural view: darker, like a photo from orbit. */
export const NATURAL_SEA_STOPS: readonly Stop[] = [
  [0, '#4a8390'],
  [-0.1, '#2f697f'],
  [-0.3, '#1d4f6d'],
  [-1.5, '#153c5c'],
  [-3.5, '#10304f'],
  [-6, '#0b2440'],
  [-11, '#07172c'],
];

export const RAMP_SIZE = 512;
const LAND_TOP = 9;
const SEA_FLOOR = 11;

/** Position of a height in the colour ramp: sea in the lower half, land in the upper half. */
export const rampPosition = (km: number): number =>
  km > 0 ? 0.5 + 0.5 * Math.sqrt(Math.min(1, km / LAND_TOP)) : 0.5 - 0.5 * Math.sqrt(Math.min(1, -km / SEA_FLOOR));

export function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [v >> 16, (v >> 8) & 255, v & 255];
}

export function colorAt(stops: readonly Stop[], km: number): [number, number, number] {
  let i = 0;
  while (i < stops.length - 2 && Math.abs(stops[i + 1][0]) < Math.abs(km)) i++;
  const [a, colorA] = stops[i];
  const [b, colorB] = stops[i + 1];
  const t = Math.max(0, Math.min(1, (km - a) / (b - a)));
  const ca = hexToRgb(colorA);
  const cb = hexToRgb(colorB);
  return [0, 1, 2].map((c) => ca[c] + (cb[c] - ca[c]) * t) as [number, number, number];
}

export function heightRamp(sea: readonly Stop[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(RAMP_SIZE * 4);
  for (let i = 0; i < RAMP_SIZE; i++) {
    const s = ((i + 0.5) / RAMP_SIZE - 0.5) * 2;
    const km = s > 0 ? s * s * LAND_TOP : -s * s * SEA_FLOOR;
    out.set([...colorAt(s > 0 ? LAND_STOPS : sea, km).map(Math.round), 255], i * 4);
  }
  return out;
}

/** Soft, well-separated colours for numbered areas such as plates. */
export function areaColor(index: number): [number, number, number] {
  const hue = (index * 0.61803398875 + 0.08) % 1;
  const sat = 0.38 + 0.14 * ((index * 7) % 3) * 0.5;
  const light = 0.58 + 0.1 * (((index * 5) % 3) - 1);
  const f = (n: number) => {
    const k = (n + hue * 12) % 12;
    return Math.round(255 * (light - sat * Math.min(light, 1 - light) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

export const BOUNDARY_COLORS = { colliding: '#ff5c4d', spreading: '#4db3ff', sliding: '#ffc94d' } as const;
