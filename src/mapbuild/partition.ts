import { findPieces, MinHeap, NONE, type Grid, type Pieces } from './grid.ts';

export interface PartitionInput {
  grid: Grid;
  /** Cells can only share a part with cells of the same group. NONE is left out. */
  group: Uint16Array;
  /** Wanted size of a part in km2, per cell. */
  target: Float32Array;
  heightKm: Float32Array;
  /** River flow on each cell, 0 to 255. */
  river: Uint8Array;
  /** Uneven ground, about 1, so borders on plains are not straight lines. */
  uneven: Float32Array;
  /** Cells that deserve a part of their own, most important first. */
  centers: number[];
}

export interface Partition {
  /** Part of every cell, or NONE. */
  part: Uint16Array<ArrayBuffer>;
  /** Group of every part. */
  group: number[];
}

/** Crossing a river or climbing feels like this many extra km, so borders settle on rivers and ridges. */
const RIVER_KM = 30;
const WIDE_RIVER_KM = 45;
const CLIMB_KM = 48;
/** Distances inside the partition are scaled so that every part should cover this many km2. */
const UNIT_KM2 = 10_000;
const CENTER_GAP = 0.55 * Math.sqrt(UNIT_KM2);
/** Islands smaller than this join a part nearby, unless they have a centre of their own. */
const ISLET_KM2 = 1_500;
const ISLET_REACH_KM = 420;
const ISLET_CLUSTER_KM = 160;
const ROUNDS = 3;

/**
 * Cuts every group into compact parts of about the wanted size. Parts grow from their centres like water
 * finding its way, slowed by rivers and slopes.
 */
export function partition(input: PartitionInput): Partition {
  const { grid, group, target, heightKm, river, uneven } = input;
  const { width, height, size, areaKm2, rowKm, cellKm } = grid;
  const pieces = findPieces(grid, group, true);
  const pace = new Float32Array(size);
  for (const i of pieces.cells) pace[i] = Math.sqrt(UNIT_KM2 / target[i]) * uneven[i];

  const label = new Int32Array(size).fill(-1);
  const dist = new Float32Array(size).fill(Infinity);
  const heap = new MinHeap();
  const groupOf: number[] = [];

  const grow = () => {
    while (heap.size > 0) {
      const i = heap.pop();
      if (heap.key > dist[i]) continue;
      const y = (i / width) | 0;
      const x = i - y * width;
      const g = group[i];
      const from = dist[i];
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const j = ny * width + (nx < 0 ? width - 1 : nx === width ? 0 : nx);
          if (j === i || group[j] !== g) continue;
          const km = dy === 0 ? rowKm[y] : dx === 0 ? cellKm : Math.hypot(rowKm[y], cellKm);
          let to = from + km * 0.5 * (pace[i] + pace[j]) + Math.abs(heightKm[i] - heightKm[j]) * CLIMB_KM;
          if (river[j] > 0 && river[i] === 0) to += RIVER_KM + (WIDE_RIVER_KM * river[j]) / 255;
          if (to < dist[j]) {
            dist[j] = to;
            label[j] = label[i];
            heap.push(to, j);
          }
        }
      }
    }
  };
  const plant = (cell: number, part: number) => {
    dist[cell] = 0;
    label[cell] = part;
    heap.push(0, cell);
  };

  const centersIn = new Map<number, number[]>();
  for (const cell of input.centers) {
    const piece = pieces.of[cell];
    if (piece >= 0) centersIn.set(piece, [...(centersIn.get(piece) ?? []), cell]);
  }

  const cut = (piece: number) => {
    const cells = pieces.cells.subarray(pieces.start[piece], pieces.start[piece + 1]);
    let share = 0;
    for (const i of cells) share += areaKm2[(i / width) | 0] / target[i];
    const count = Math.max(1, Math.round(share));
    const first = groupOf.length;
    const seeds: number[] = [];
    const add = (cell: number) => {
      plant(cell, first + seeds.length);
      seeds.push(cell);
      grow();
    };
    for (const cell of centersIn.get(piece) ?? []) {
      if (seeds.length < count && dist[cell] > CENTER_GAP) add(cell);
    }
    const fixed = seeds.length;
    if (fixed === 0) add(middle(grid, cells));
    while (seeds.length < count) {
      let far = cells[0];
      for (const i of cells) if (dist[i] > dist[far]) far = i;
      if (dist[far] === 0) break;
      add(far);
    }

    for (let round = 0; round < ROUNDS && seeds.length > fixed; round++) {
      const moved = middles(grid, cells, label, first, seeds.length);
      for (let s = fixed; s < seeds.length; s++) seeds[s] = moved[s];
      for (const i of cells) dist[i] = Infinity;
      seeds.forEach((cell, s) => plant(cell, first + s));
      grow();
    }
    smooth(grid, cells, label, group);
    for (let s = 0; s < seeds.length; s++) groupOf.push(group[cells[0]]);
    mergeSmall(grid, cells, label, first, seeds.length, fixed, target);
  };

  // The largest piece of a group always counts as mainland, however small it is.
  const largest = new Map<number, number>();
  pieces.areaKm2.forEach((area, p) => {
    const g = group[pieces.cells[pieces.start[p]]];
    const best = largest.get(g);
    if (best === undefined || area > pieces.areaKm2[best]) largest.set(g, p);
  });
  const islets: number[] = [];
  pieces.areaKm2.forEach((area, p) => {
    const g = group[pieces.cells[pieces.start[p]]];
    if (area >= ISLET_KM2 || largest.get(g) === p || centersIn.has(p)) cut(p);
    else islets.push(p);
  });
  attachIslets(grid, group, pieces, islets, label, groupOf);
  return compact(label, groupOf, pieces.cells, size);
}

/** The cell nearest to the middle of a set of cells. */
function middle(grid: Grid, cells: Int32Array): number {
  return middles(grid, cells, null, 0, 1)[0];
}

/** For parts first, first + 1 and so on: the cell of the part nearest to the part's middle. */
function middles(grid: Grid, cells: Int32Array, label: Int32Array | null, first: number, count: number): number[] {
  const { width, height, areaKm2 } = grid;
  const sum = new Float64Array(count * 3);
  let X = 0;
  let Y = 0;
  let Z = 0;
  const vec = (i: number) => {
    const y = (i / width) | 0;
    const phi = ((i - y * width + 0.5) / width) * 2 * Math.PI;
    const theta = ((y + 0.5) / height) * Math.PI;
    X = -Math.cos(phi) * Math.sin(theta);
    Y = -Math.cos(theta);
    Z = Math.sin(phi) * Math.sin(theta);
  };
  for (const i of cells) {
    const p = label ? label[i] - first : 0;
    const a = areaKm2[(i / width) | 0];
    vec(i);
    sum[p * 3] += X * a;
    sum[p * 3 + 1] += Y * a;
    sum[p * 3 + 2] += Z * a;
  }
  const best = new Array<number>(count).fill(cells[0]);
  const reach = new Float64Array(count).fill(-Infinity);
  for (const i of cells) {
    const p = label ? label[i] - first : 0;
    vec(i);
    const d = X * sum[p * 3] + Y * sum[p * 3 + 1] + Z * sum[p * 3 + 2];
    if (d > reach[p]) {
      reach[p] = d;
      best[p] = i;
    }
  }
  return best;
}

/** Gives thin spikes of one part to the part around them. */
function smooth(grid: Grid, cells: Int32Array, label: Int32Array, group: Uint16Array): void {
  const { width, height } = grid;
  for (let pass = 0; pass < 2; pass++) {
    for (const i of cells) {
      const y = (i / width) | 0;
      const x = i - y * width;
      const around = [
        y * width + (x + 1 === width ? 0 : x + 1),
        y * width + (x === 0 ? width - 1 : x - 1),
        y + 1 < height ? i + width : -1,
        y > 0 ? i - width : -1,
      ];
      let same = 0;
      for (const j of around) if (j >= 0 && group[j] === group[i] && label[j] === label[i]) same++;
      if (same > 1) continue;
      for (const j of around) {
        if (j < 0 || group[j] !== group[i] || label[j] === label[i]) continue;
        let votes = 0;
        for (const k of around) if (k >= 0 && group[k] === group[i] && label[k] === label[j]) votes++;
        if (votes >= 2 && votes > same) {
          label[i] = label[j];
          break;
        }
      }
    }
  }
}

/** Joins parts that came out far too small with the neighbour they touch most. */
function mergeSmall(
  grid: Grid, cells: Int32Array, label: Int32Array, first: number, count: number, fixed: number, target: Float32Array,
): void {
  const { width, height, areaKm2 } = grid;
  const share = new Float64Array(count);
  for (const i of cells) share[label[i] - first] += areaKm2[(i / width) | 0] / target[i];
  for (;;) {
    let small = -1;
    for (let p = fixed; p < count; p++) if (share[p] > 0 && share[p] < 0.3 && (small < 0 || share[p] < share[small])) small = p;
    if (small < 0) return;
    const touching = new Map<number, number>();
    for (const i of cells) {
      if (label[i] !== first + small) continue;
      const y = (i / width) | 0;
      const x = i - y * width;
      for (const j of [y * width + ((x + 1) % width), y * width + ((x + width - 1) % width), i + width, i - width]) {
        if (j < 0 || j >= width * height) continue;
        const other = label[j] - first;
        if (other >= 0 && other < count && other !== small) touching.set(other, (touching.get(other) ?? 0) + 1);
      }
    }
    const [into] = [...touching].reduce((a, b) => (b[1] > a[1] ? b : a), [-1, 0]);
    if (into < 0) {
      share[small] = Infinity;
      continue;
    }
    for (const i of cells) if (label[i] === first + small) label[i] = first + into;
    share[into] += share[small];
    share[small] = 0;
  }
}

/** Small islands join the nearest part of their group; those far from any part form island groups. */
function attachIslets(
  grid: Grid, group: Uint16Array, pieces: Pieces, islets: number[], label: Int32Array, groupOf: number[],
): void {
  const { width, height } = grid;
  const isIslet = new Uint8Array(pieces.areaKm2.length);
  for (const p of islets) isIslet[p] = 1;
  const coast = new Map<number, number[]>();
  for (let p = 0; p < pieces.areaKm2.length; p++) {
    if (isIslet[p]) continue;
    const g = group[pieces.cells[pieces.start[p]]];
    const list = coast.get(g) ?? [];
    coast.set(g, list);
    for (let n = pieces.start[p]; n < pieces.start[p + 1]; n++) {
      const i = pieces.cells[n];
      const y = (i / width) | 0;
      const x = i - y * width;
      const inside = y > 0 && y < height - 1 && group[i - width] === g && group[i + width] === g &&
        group[y * width + ((x + 1) % width)] === g && group[y * width + ((x + width - 1) % width)] === g;
      if (!inside) list.push(i);
    }
  }
  const radius = (grid.cellKm * height) / Math.PI;
  const nearest = (from: [number, number, number], cells: number[]) => {
    let best = -1;
    let reach = -2;
    for (const c of cells) {
      const v = grid.vec(c);
      const d = v[0] * from[0] + v[1] * from[1] + v[2] * from[2];
      if (d > reach) {
        reach = d;
        best = c;
      }
    }
    return { cell: best, km: Math.acos(Math.min(1, reach)) * radius };
  };

  const alone: { piece: number; at: [number, number, number] }[] = [];
  for (const p of islets) {
    const g = group[pieces.cells[pieces.start[p]]];
    const at = grid.vec(pieces.cells[pieces.start[p]]);
    const { cell, km } = nearest(at, coast.get(g) ?? []);
    if (cell >= 0 && km <= ISLET_REACH_KM) {
      for (let n = pieces.start[p]; n < pieces.start[p + 1]; n++) label[pieces.cells[n]] = label[cell];
    } else {
      alone.push({ piece: p, at });
    }
  }
  while (alone.length > 0) {
    const cluster = [alone.shift()!];
    const g = group[pieces.cells[pieces.start[cluster[0].piece]]];
    const part = groupOf.length;
    groupOf.push(g);
    for (const member of cluster) {
      for (let n = pieces.start[member.piece]; n < pieces.start[member.piece + 1]; n++) label[pieces.cells[n]] = part;
      for (let k = alone.length - 1; k >= 0; k--) {
        const other = alone[k];
        if (group[pieces.cells[pieces.start[other.piece]]] !== g) continue;
        const dot = member.at[0] * other.at[0] + member.at[1] * other.at[1] + member.at[2] * other.at[2];
        if (Math.acos(Math.min(1, dot)) * radius <= ISLET_CLUSTER_KM) cluster.push(...alone.splice(k, 1));
      }
    }
  }
}

/** Renumbers the parts that are left, ordered by group. */
function compact(label: Int32Array, groupOf: number[], cells: Int32Array, size: number): Partition {
  const used = new Set<number>();
  for (const i of cells) used.add(label[i]);
  const order = [...used].sort((a, b) => groupOf[a] - groupOf[b] || a - b);
  const number = new Uint16Array(groupOf.length);
  order.forEach((old, n) => (number[old] = n));
  const part = new Uint16Array(size).fill(NONE);
  for (const i of cells) part[i] = number[label[i]];
  return { part, group: order.map((old) => groupOf[old]) };
}
