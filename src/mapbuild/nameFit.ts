import { lonLatToVec, vecToLonLat } from '../shared/geo.ts';
import type { Grid } from './grid.ts';

/** Where a name is written on the map: along a slightly bent line that lies on the planet. */
export interface NameShape {
  /** Middle of the line, in degrees. */
  lon: number;
  lat: number;
  /** Direction of the text in radians, from east towards north. */
  angle: number;
  /** How far the middle of the line lies above its ends, as a share of its length. */
  bend: number;
  /** Length of the line and height of the letters, in radians on the planet. */
  length: number;
  size: number;
}

/** Space between the letters of names on the map, in letter heights. */
const SPACING = 0.16;
const NARROW = new Set([...'iljtfrI.,\'’ ']);
const WIDE = new Set([...'mwMW']);

/** Rough width of a name in letter heights, before the real font is known. */
export function nameWidth(name: string, capitals: boolean): number {
  let width = 0;
  for (const c of name) width += (NARROW.has(capitals ? c.toUpperCase() : c) ? 0.36 : WIDE.has(c) ? 0.92 : capitals ? 0.7 : 0.55) + SPACING;
  return Math.max(0.5, width - SPACING);
}

export interface FitOptions {
  /** Smallest and largest letter height, in radians. */
  min: number;
  max: number;
  /** How far letters may be pulled apart to fill the area, as a multiple of the natural width. */
  stretch: number;
  /** Bridges the water between islands, so a name can run across an island group. */
  bridge?: boolean;
  /** The steepest a name may lie, in radians. */
  tilt?: number;
  /** How strongly a name may bend, as a share of the usual. */
  curve?: number;
  /** Places the name should keep clear of. */
  avoid?: Box[];
}

/** A rectangle around a place: how far it reaches each way, in radians. */
export interface Box {
  lon: number;
  lat: number;
  west: number;
  east: number;
  south: number;
  north: number;
}

const SQUARES = 64;

/** Finds the largest place for a name inside an area of the map. */
export function fitName(cells: ArrayLike<number>, width: number, grid: Grid, options: FitOptions): NameShape {
  const { min, max, stretch, bridge, tilt = Math.PI / 2, curve = 1, avoid = [] } = options;
  // ---- draw the area on a small flat grid around its middle ----------------------------------------
  const n = cells.length;
  const sum = [0, 0, 0];
  const skip = Math.max(1, Math.floor(n / 6000));
  for (let k = 0; k < n; k += skip) {
    const v = grid.vec(cells[k]);
    for (let c = 0; c < 3; c++) sum[c] += v[c] * grid.areaKm2[Math.floor(cells[k] / grid.width)];
  }
  const length = Math.hypot(...sum) || 1;
  const [lon0, lat0] = vecToLonLat(sum[0] / length, sum[1] / length, sum[2] / length);
  const plane = tangentPlane(lon0, lat0);
  const us = new Float64Array(n);
  const vs = new Float64Array(n);
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let k = 0; k < n; k++) {
    const [u, v] = plane.flatten(grid.vec(cells[k]));
    us[k] = u;
    vs[k] = v;
    if (u < u0) u0 = u;
    if (u > u1) u1 = u;
    if (v < v0) v0 = v;
    if (v > v1) v1 = v;
  }
  const cellSize = (grid.cellKm * Math.PI) / (grid.cellKm * grid.height);
  const square = Math.max(cellSize * 1.25, Math.max(u1 - u0, v1 - v0) / SQUARES);
  const w = Math.ceil((u1 - u0) / square) + 5;
  const h = Math.ceil((v1 - v0) / square) + 5;
  let mask = new Uint8Array(w * h);
  const column = (u: number) => (u - u0) / square + 2.5;
  const row = (v: number) => (v - v0) / square + 2.5;
  for (let k = 0; k < n; k++) mask[Math.floor(row(vs[k])) * w + Math.floor(column(us[k]))] = 1;
  mask = fillHoles(mask, w, h, bridge ? 2 : 5);
  if (bridge) mask = fillHoles(mask, w, h, 3);
  for (const box of avoid) {
    const [u, v] = plane.flatten(lonLatToVec(box.lon, box.lat));
    for (let y = Math.max(0, Math.floor(row(v - box.south))); y <= Math.min(h - 1, Math.floor(row(v + box.north))); y++) {
      for (let x = Math.max(0, Math.floor(column(u - box.west))); x <= Math.min(w - 1, Math.floor(column(u + box.east))); x++) mask[y * w + x] = 0;
    }
  }
  const depth = squareDepth(mask, w, h);
  const depthAt = (u: number, v: number) => {
    const x = Math.floor(column(u));
    const y = Math.floor(row(v));
    return x < 0 || y < 0 || x >= w || y >= h ? 0 : depth[y * w + x] * square;
  };

  // ---- try straight lines in many directions --------------------------------------------------------
  let best = { size: 0, score: 0, u: 0, v: 0, angle: 0, bend: 0, length: 0 };
  const reach = Math.hypot(u1 - u0, v1 - v0) / 2;
  const [mu, mv] = [(u0 + u1) / 2, (v0 + v1) / 2];
  const steps = Math.ceil((2 * reach) / square);
  const line = new Float64Array(steps + 1);
  for (let a = -5; a <= 6; a++) {
    const angle = (a * Math.PI) / 12;
    if (Math.abs(angle) > tilt + 1e-9) continue;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    // Nearly upright names are hard to read, so they must be clearly larger to win.
    const favor = 1 - 0.3 * Math.abs(sin) ** 1.5;
    for (let q = -reach; q <= reach; q += square) {
      for (let s = 0; s <= steps; s++) {
        const p = -reach + s * square;
        line[s] = depthAt(mu + p * cos - q * sin, mv + p * sin + q * cos);
      }
      const found = widestSpan(line, square, width, Math.min(max, best.score / favor), max);
      if (!found || found.size * favor <= best.score) continue;
      const p = -reach + found.middle * square;
      best = { size: found.size, score: found.size * favor, u: mu + p * cos - q * sin, v: mv + p * sin + q * cos, angle, bend: 0, length: found.size * width };
    }
  }

  if (best.size === 0) {
    best = { ...best, u: us[0], v: vs[0], size: min, length: min * width };
  } else {
    best = bendLine(best, width, max, depthAt, square, curve);
    best.length = pullApart(best, width, stretch, depthAt, square);
  }
  if (best.size < min) {
    best.length = Math.max(best.length, min * width);
    best.size = min;
  }
  // The direction of north changes across the plane, so measure the angle again where the name lies.
  const [lon, lat] = plane.place(best.u, best.v);
  const ahead = plane.place(best.u + 0.01 * Math.cos(best.angle), best.v + 0.01 * Math.sin(best.angle));
  const [east, north] = tangentPlane(lon, lat).flatten(lonLatToVec(...ahead));
  return { lon, lat, angle: Math.atan2(north, east), bend: best.bend, length: best.length, size: best.size };
}

type Line = { size: number; score: number; u: number; v: number; angle: number; bend: number; length: number };

/** The largest letters that fit somewhere on a line, given the free space on both sides of every point. */
function widestSpan(line: Float64Array, square: number, width: number, atLeast: number, max: number) {
  let low = atLeast;
  let high = max;
  let found: { size: number; middle: number } | null = null;
  const test = (size: number): number => {
    const need = Math.max(2, Math.round((size * width) / square));
    let run = 0;
    let bestMiddle = -1;
    let bestSpare = -1;
    for (let s = 0; s <= line.length; s++) {
      if (s < line.length && line[s] >= size * 0.62) {
        run++;
        continue;
      }
      if (run >= need && run > bestSpare) {
        bestSpare = run;
        bestMiddle = s - run / 2 - 0.5;
      }
      run = 0;
    }
    return bestMiddle;
  };
  if (atLeast > 0 && test(atLeast) < 0) return null;
  for (let i = 0; i < 7; i++) {
    const size = (low + high) / 2;
    const middle = test(size);
    if (middle >= 0) {
      found = { size, middle };
      low = size;
    } else high = size;
  }
  return found;
}

/** Height of a bent line above its straight one, for t from -0.5 to 0.5 along it. */
export const bendHeight = (t: number, bend: number): number => bend * (1 / 6 - 2 * t * t) * 2;

function spanFits(l: Line, size: number, length: number, depthAt: (u: number, v: number) => number, square: number): boolean {
  const [cos, sin] = [Math.cos(l.angle), Math.sin(l.angle)];
  const samples = Math.max(6, Math.ceil(length / square));
  for (let i = 0; i <= samples; i++) {
    const t = i / samples - 0.5;
    const p = t * length;
    const q = bendHeight(t, l.bend) * length;
    if (depthAt(l.u + p * cos - q * sin, l.v + p * sin + q * cos) < size * 0.62) return false;
  }
  return true;
}

/** Bends the line to follow the area when that gives larger letters. */
function bendLine(start: Line, width: number, max: number, depthAt: (u: number, v: number) => number, square: number, curve: number): Line {
  let best = start;
  const [cos, sin] = [Math.cos(start.angle), Math.sin(start.angle)];
  for (const bend of [-0.16, -0.11, -0.06, 0.06, 0.11, 0.16].map((b) => b * curve)) {
    for (let shift = -2; shift <= 2; shift++) {
      const l = { ...start, bend, u: start.u - shift * square * 1.5 * sin, v: start.v + shift * square * 1.5 * cos };
      let size = best.size * 1.05;
      while (size <= max && spanFits(l, size, size * width, depthAt, square)) {
        best = { ...l, size, length: size * width };
        size *= 1.05;
      }
    }
  }
  return best;
}

/** Spreads the letters over a long area. */
function pullApart(l: Line, width: number, stretch: number, depthAt: (u: number, v: number) => number, square: number): number {
  const natural = l.size * width;
  let length = natural;
  for (let s = 1.08; s <= stretch; s += 0.08) {
    if (!spanFits(l, l.size * 0.92, natural * s, depthAt, square)) break;
    length = natural * s;
  }
  return length;
}

/** Fills empty squares that have at least `enough` filled neighbours. */
function fillHoles(mask: Uint8Array<ArrayBuffer>, w: number, h: number, enough: number): Uint8Array<ArrayBuffer> {
  const out = mask.slice();
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (mask[i]) continue;
      const around = mask[i - 1] + mask[i + 1] + mask[i - w] + mask[i + w] + mask[i - w - 1] + mask[i - w + 1] + mask[i + w - 1] + mask[i + w + 1];
      if (around >= enough) out[i] = 1;
    }
  }
  return out;
}

/** Distance in squares from every filled square to the nearest empty one. */
function squareDepth(mask: Uint8Array, w: number, h: number): Float32Array {
  const depth = Float32Array.from(mask, (m) => (m ? 1e6 : 0));
  const relax = (i: number, j: number, d: number) => {
    if (depth[j] + d < depth[i]) depth[i] = depth[j] + d;
  };
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      relax(i, i - 1, 1);
      relax(i, i - w, 1);
      relax(i, i - w - 1, 1.414);
      relax(i, i - w + 1, 1.414);
    }
  }
  for (let y = h - 2; y > 0; y--) {
    for (let x = w - 2; x > 0; x--) {
      const i = y * w + x;
      relax(i, i + 1, 1);
      relax(i, i + w, 1);
      relax(i, i + w + 1, 1.414);
      relax(i, i + w - 1, 1.414);
    }
  }
  return depth;
}

/** A flat map around one place: x runs east and y north, and distances from the middle are true, in radians. */
export function tangentPlane(lon: number, lat: number) {
  const c = lonLatToVec(lon, lat);
  const flat = Math.hypot(c[0], c[2]) || 1;
  const e = [c[2] / flat, 0, -c[0] / flat];
  const n = [c[1] * e[2] - c[2] * e[1], c[2] * e[0] - c[0] * e[2], c[0] * e[1] - c[1] * e[0]];
  return {
    flatten(p: readonly number[]): [number, number] {
      const u = p[0] * e[0] + p[1] * e[1] + p[2] * e[2];
      const v = p[0] * n[0] + p[1] * n[1] + p[2] * n[2];
      const s = Math.hypot(u, v);
      if (s < 1e-12) return [0, 0];
      const angle = Math.atan2(s, p[0] * c[0] + p[1] * c[1] + p[2] * c[2]);
      return [(u / s) * angle, (v / s) * angle];
    },
    vec(u: number, v: number): [number, number, number] {
      const angle = Math.hypot(u, v);
      const s = angle < 1e-12 ? 1 : Math.sin(angle) / angle;
      const k = Math.cos(angle);
      return [0, 1, 2].map((i) => c[i] * k + (e[i] * u + n[i] * v) * s) as [number, number, number];
    },
    place(u: number, v: number): [number, number] {
      return vecToLonLat(...this.vec(u, v));
    },
  };
}
