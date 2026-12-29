import { lonLatToVec, vecToLonLat } from '../shared/geo.ts';
import { noise3 } from '../shared/noise.ts';
import type { Grid } from './grid.ts';

export interface Rivers {
  /** Points of every river from source to mouth: x and y from 0 to 1, and flow from 0 to 1. */
  points: Float32Array<ArrayBuffer>;
  /** River r has the points start[r] up to start[r + 1] - 1. */
  start: Uint32Array<ArrayBuffer>;
  /** Flow on each cell a river runs through, 1 to 255; 0 elsewhere. */
  cells: Uint8Array<ArrayBuffer>;
}

/** Points drawn for each of TWC's river pieces, which are about 20 km long. */
const PIECES = 6;
/** How often the steps of TWC's grid are evened out. */
const SMOOTHING = 3;
/** Bends of about this size push the river aside by up to `reach` km. */
const BENDS = [{ km: 70, reach: 26 }, { km: 30, reach: 11 }, { km: 13, reach: 4 }];
/** Rivers keep to TWC's course over their last pieces, so they still end at the coast. */
const CALM_PIECES = 5;

const wrap = (d: number) => d - Math.round(d);

/** Joins TWC's loose river pieces into rivers with natural bends. Where two meet, the larger one carries on. */
export function buildRivers(pieces: Float32Array | null, grid: Grid): Rivers {
  // ---- places where pieces meet ---------------------------------------------------------------------
  const x: number[] = [];
  const y: number[] = [];
  const flow: number[] = [];
  /** Place the water flows to, and the one most of it comes from, or -1. */
  const next: number[] = [];
  const main: number[] = [];
  const mainFlow: number[] = [];
  const numbers = new Map<string, number>();
  const placeAt = (px: number, py: number, water: number): number => {
    const key = `${Math.round(px * 1e6)},${Math.round(py * 1e6)}`;
    let n = numbers.get(key);
    if (n === undefined) {
      n = x.length;
      numbers.set(key, n);
      x.push(px);
      y.push(py);
      flow.push(0);
      next.push(-1);
      main.push(-1);
      mainFlow.push(-1);
    }
    flow[n] = Math.max(flow[n], water);
    return n;
  };
  for (let s = 0; pieces && s + 6 <= pieces.length; s += 6) {
    const a = placeAt(pieces[s], pieces[s + 1], pieces[s + 2]);
    const b = placeAt(pieces[s + 3], pieces[s + 4], pieces[s + 5]);
    if (a === b) continue;
    next[a] = b;
    if (pieces[s + 5] > mainFlow[b]) [mainFlow[b], main[b]] = [pieces[s + 5], a];
  }

  const lines: number[][] = [];
  for (let source = 0; source < x.length; source++) {
    if (main[source] >= 0 || next[source] < 0) continue;
    const line = [source];
    const seen = new Set(line);
    for (let n = next[source]; n >= 0 && !seen.has(n); n = next[n]) {
      const before = line[line.length - 1];
      line.push(n);
      seen.add(n);
      if (main[n] !== before) break;
    }
    lines.push(line);
  }
  lines.sort((a, b) => b.length - a.length);

  for (let round = 0; round < SMOOTHING; round++) {
    const [oldX, oldY] = [x.slice(), y.slice()];
    for (let n = 0; n < x.length; n++) {
      if (main[n] < 0 || next[n] < 0) continue;
      x[n] += (wrap(oldX[main[n]] - oldX[n]) + wrap(oldX[next[n]] - oldX[n])) / 4;
      y[n] += (oldY[main[n]] - 2 * oldY[n] + oldY[next[n]]) / 4;
    }
  }
  const wild = next.map((_, n) => {
    let steps = 0;
    for (let at = n; next[at] >= 0 && steps < CALM_PIECES; at = next[at]) steps++;
    return steps / CALM_PIECES;
  });

  // ---- rounded and bent lines -----------------------------------------------------------------------
  const cells = new Uint8Array(grid.size);
  const points: number[] = [];
  const start = new Uint32Array(lines.length + 1);
  const radiusKm = (grid.cellKm * grid.height) / Math.PI;
  lines.forEach((line, r) => {
    const at = (i: number) => line[Math.max(0, Math.min(line.length - 1, i))];
    for (let i = 0; i < line.length; i++) {
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      for (let k = 0; k < (i + 1 < line.length ? PIECES : 1); k++) {
        const t = k / PIECES;
        const px = x[b] + curve(wrap(x[a] - x[b]), 0, wrap(x[c] - x[b]), wrap(x[d] - x[b]), t);
        const py = curve(y[a], y[b], y[c], y[d], t);
        points.push(...bend(px, py, wild[b] + (wild[c] - wild[b]) * t, radiusKm), flow[b] + (flow[c] - flow[b]) * t);
      }
    }
    start[r + 1] = points.length / 3;
    for (let p = start[r]; p + 1 < start[r + 1]; p++) mark(cells, grid, points, p * 3);
  });
  return { points: new Float32Array(points), start, cells };
}

/** A smooth curve from b to c, for t from 0 to 1. */
const curve = (a: number, b: number, c: number, d: number, t: number) =>
  b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));

/** Moves a point aside. Points at the same place move together, so rivers that meet still do. */
function bend(x: number, y: number, strength: number, radiusKm: number): [number, number] {
  const p = lonLatToVec(x * 360 - 180, y * 180 - 90);
  const moved = [...p];
  BENDS.forEach(({ km, reach }, o) => {
    const [a, b, c] = p.map((v) => (v * radiusKm) / km);
    for (let i = 0; i < 3; i++) moved[i] += (noise3(a, b, c, 40 + o * 3 + i) * reach * strength) / radiusKm;
  });
  const length = Math.hypot(...moved);
  const [lon, lat] = vecToLonLat(moved[0] / length, moved[1] / length, moved[2] / length);
  return [(lon + 180) / 360, (lat + 90) / 180];
}

/** Marks the cells under a river piece so that no step between neighbouring cells can slip across it. */
function mark(cells: Uint8Array, { width, height }: Grid, points: number[], at: number): void {
  const [x0, y0, flow0, x1, y1, flow1] = points.slice(at, at + 6);
  const dx = wrap(x1 - x0) * width;
  const dy = (y1 - y0) * height;
  const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * 4) + 1;
  let lastX = NaN;
  let lastY = NaN;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = Math.floor(x0 * width + dx * t);
    const y = Math.max(0, Math.min(height - 1, Math.floor(y0 * height + dy * t)));
    const flow = Math.max(1, Math.min(255, Math.round((flow0 + (flow1 - flow0) * t) * 255)));
    const put = (cx: number, cy: number) => {
      const cell = cy * width + (((cx % width) + width) % width);
      if (cells[cell] < flow) cells[cell] = flow;
    };
    if (x !== lastX && y !== lastY && i > 0) put(lastX, y);
    put(x, y);
    lastX = x;
    lastY = y;
  }
}
