import { Rng } from '../shared/rng.ts';
import { findPieces, Grid, MinHeap, NONE } from './grid.ts';

export interface SeaMap {
  /** Sea zones are 0 up to zones - 1, lakes follow, and land is NONE. */
  cells: Uint16Array<ArrayBuffer>;
  zones: number;
  lakes: number;
}

/** Smaller waters are lakes: no ships, and armies walk around them. */
const NAVIGABLE_KM2 = 100_000;
/** Ponds smaller than this share one number. */
const LAKE_KM2 = 300;
/** Zones are small along coasts, where they matter for ports and landings, and large in the open ocean. */
const COAST_SPACING_KM = 230;
const OCEAN_SPACING_KM = 680;
const COAST_BELT_KM = 200;
const OPEN_OCEAN_KM = 1300;
const SMALLEST_ZONE_KM2 = 5_000;
/** Zones are laid out on a grid this many times coarser, then drawn on the full one. */
const COARSE = 4;

export function buildSeas(heightKm: Float32Array, grid: Grid, radiusKm: number): SeaMap {
  const { width, height, size } = grid;
  const water = new Uint16Array(size);
  for (let i = 0; i < size; i++) water[i] = heightKm[i] > 0 ? NONE : 0;
  const bodies = findPieces(grid, water, false);
  const navigable = bodies.areaKm2.map((area) => area >= NAVIGABLE_KM2);

  const coarse = new Grid(Math.max(8, width / COARSE), Math.max(4, height / COARSE), radiusKm);
  const f = width / coarse.width;
  const body = new Int32Array(coarse.size).fill(-1);
  for (let y = 0, c = 0; y < coarse.height; y++) {
    for (let x = 0; x < coarse.width; x++, c++) {
      const count = new Map<number, number>();
      for (let dy = 0; dy < f; dy++) {
        for (let dx = 0; dx < f; dx++) {
          const b = bodies.of[(y * f + dy) * width + x * f + dx];
          if (b >= 0 && navigable[b]) count.set(b, (count.get(b) ?? 0) + 1);
        }
      }
      for (const [b, n] of count) if (n * 2 >= f * f) body[c] = b;
    }
  }

  const { label, seeds } = layOutZones(coarse, body);
  const cells = new Uint16Array(size).fill(NONE);
  const seedVec = seeds.map((s) => coarse.vec(s));
  const near: number[] = [];
  for (let y = 0, i = 0; y < height; y++) {
    const cy = Math.floor(y / f);
    for (let x = 0; x < width; x++, i++) {
      const b = bodies.of[i];
      if (b < 0 || !navigable[b]) continue;
      const cx = Math.floor(x / f);
      near.length = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= coarse.height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const c = ny * coarse.width + ((cx + dx + coarse.width) % coarse.width);
          if (body[c] === b && !near.includes(label[c])) near.push(label[c]);
        }
      }
      if (near.length === 0) continue;
      let best = near[0];
      if (near.length > 1) {
        const v = grid.vec(i);
        let reach = -2;
        for (const zone of near) {
          const s = seedVec[zone];
          const d = v[0] * s[0] + v[1] * s[1] + v[2] * s[2];
          if (d > reach) {
            reach = d;
            best = zone;
          }
        }
      }
      cells[i] = best;
    }
  }

  const zones = tidyZones(grid, cells, bodies.of, navigable, seeds.length);
  let lakes = 0;
  let pond = -1;
  const lakeOf = bodies.areaKm2.map((area, b) => {
    if (navigable[b]) return -1;
    if (area >= LAKE_KM2) return lakes++;
    if (pond < 0) pond = lakes++;
    return pond;
  });
  for (const i of bodies.cells) if (!navigable[bodies.of[i]]) cells[i] = zones + lakeOf[bodies.of[i]];
  return { cells, zones, lakes };
}

/** Spreads zone centres over the water, close together along coasts, and gives each coarse cell to the nearest. */
function layOutZones(coarse: Grid, body: Int32Array): { label: Int32Array; seeds: number[] } {
  const { width, height, size, rowKm, cellKm } = coarse;
  const heap = new MinHeap();
  const spread = (dist: Float32Array, label: Int32Array | null, open: (from: number, to: number) => boolean) => {
    while (heap.size > 0) {
      const i = heap.pop();
      if (heap.key > dist[i]) continue;
      const y = (i / width) | 0;
      const x = i - y * width;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const j = ny * width + ((x + dx + width) % width);
          if (j === i || !open(i, j)) continue;
          const to = dist[i] + (dy === 0 ? rowKm[y] : dx === 0 ? cellKm : Math.hypot(rowKm[y], cellKm));
          if (to < dist[j]) {
            dist[j] = to;
            if (label) label[j] = label[i];
            heap.push(to, j);
          }
        }
      }
    }
  };

  const toCoast = new Float32Array(size).fill(Infinity);
  for (let c = 0; c < size; c++) {
    if (body[c] >= 0) continue;
    toCoast[c] = 0;
    heap.push(0, c);
  }
  spread(toCoast, null, () => true);

  const order: number[] = [];
  for (let c = 0; c < size; c++) if (body[c] >= 0) order.push(c);
  // Rows near the poles hold far more cells per km2, so skip most of them when picking centres.
  const rng = new Rng('sea zones');
  const picks = order.filter((c) => rng.chance(Math.max(0.02, rowKm[(c / width) | 0] / cellKm)));
  rng.shuffle(picks);
  const covered = new Uint8Array(size);
  const label = new Int32Array(size).fill(-1);
  const dist = new Float32Array(size).fill(Infinity);
  const seeds: number[] = [];
  const plant = (c: number) => {
    label[c] = seeds.push(c) - 1;
    dist[c] = 0;
    heap.push(0, c);
  };
  const cover = (c: number) => {
    const far = Math.max(0, Math.min(1, (toCoast[c] - COAST_BELT_KM) / (OPEN_OCEAN_KM - COAST_BELT_KM)));
    const spacing = COAST_SPACING_KM + (OCEAN_SPACING_KM - COAST_SPACING_KM) * far;
    const v = coarse.vec(c);
    const limit = Math.cos((spacing * Math.PI) / (cellKm * height));
    const y = (c / width) | 0;
    const rows = Math.ceil(spacing / cellKm);
    for (let ny = Math.max(0, y - rows); ny <= Math.min(height - 1, y + rows); ny++) {
      const columns = Math.min(width >> 1, Math.ceil(spacing / rowKm[ny]) + 1);
      for (let dx = -columns; dx <= columns; dx++) {
        const j = ny * width + ((((c - y * width + dx) % width) + width) % width);
        if (covered[j]) continue;
        const u = coarse.vec(j);
        if (u[0] * v[0] + u[1] * v[1] + u[2] * v[2] > limit) covered[j] = 1;
      }
    }
  };
  for (const c of [...picks, ...order]) {
    if (covered[c]) continue;
    plant(c);
    cover(c);
  }
  spread(dist, label, (from, to) => body[to] === body[from]);
  // Bays cut off from every centre get one of their own.
  for (const c of order) {
    if (label[c] >= 0) continue;
    plant(c);
    spread(dist, label, (from, to) => body[to] === body[from]);
  }
  return { label, seeds };
}

/** Makes every zone one connected area, fills the gaps, and joins tiny zones with a neighbour. Returns their number. */
function tidyZones(grid: Grid, cells: Uint16Array, bodyOf: Int32Array, navigable: boolean[], count: number): number {
  const { width, size } = grid;
  const neighbors = (i: number) => {
    const y = (i / width) | 0;
    const x = i - y * width;
    return [y * width + ((x + 1) % width), y * width + ((x + width - 1) % width), i + width < size ? i + width : -1, i - width];
  };
  const fill = () => {
    let edge: number[] = [];
    for (let i = 0; i < size; i++) {
      if (cells[i] !== NONE || bodyOf[i] < 0 || !navigable[bodyOf[i]]) continue;
      if (neighbors(i).some((j) => j >= 0 && cells[j] !== NONE)) edge.push(i);
    }
    while (edge.length > 0) {
      const next = new Set<number>();
      const found = edge.map((i) => neighbors(i).map((j) => (j >= 0 ? cells[j] : NONE)).find((z) => z !== NONE) ?? NONE);
      edge.forEach((i, k) => (cells[i] = found[k]));
      for (const i of edge) {
        for (const j of neighbors(i)) if (j >= 0 && cells[j] === NONE && bodyOf[j] >= 0 && navigable[bodyOf[j]]) next.add(j);
      }
      edge = [...next];
    }
  };

  fill();
  let pieces = findPieces(grid, cells, false);
  const largest = new Map<number, number>();
  pieces.areaKm2.forEach((area, p) => {
    const zone = cells[pieces.cells[pieces.start[p]]];
    if (area > (pieces.areaKm2[largest.get(zone) ?? -1] ?? 0)) largest.set(zone, p);
  });
  const clear = (p: number) => {
    for (let n = pieces.start[p]; n < pieces.start[p + 1]; n++) cells[pieces.cells[n]] = NONE;
  };
  pieces.areaKm2.forEach((area, p) => {
    if (largest.get(cells[pieces.cells[pieces.start[p]]]) !== p || area < SMALLEST_ZONE_KM2) clear(p);
  });
  fill();

  const number = new Map<number, number>();
  for (let i = 0; i < size; i++) {
    if (cells[i] === NONE) continue;
    let n = number.get(cells[i]);
    if (n === undefined) number.set(cells[i], (n = number.size));
    cells[i] = n;
  }
  // Whatever is still empty had no zone in reach at all.
  pieces = findPieces(grid, cells.map((z, i) => (z === NONE && bodyOf[i] >= 0 && navigable[bodyOf[i]] ? 0 : NONE)), false);
  pieces.areaKm2.forEach((_, p) => {
    for (let n = pieces.start[p]; n < pieces.start[p + 1]; n++) cells[pieces.cells[n]] = number.size + p;
  });
  return count === 0 && pieces.areaKm2.length === 0 ? 0 : number.size + pieces.areaKm2.length;
}
