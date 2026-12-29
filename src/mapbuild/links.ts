import { type Grid, NONE } from './grid.ts';

/** How two neighbouring provinces touch. */
export const LINK = {
  /** An open land border. */
  land: 0,
  /** A land border along a river. Attacking across it is harder. */
  river: 1,
  /** Two coasts so close that armies can cross the water between them. */
  strait: 2,
  /** Land and sea: ports, landings and shore bombardment. */
  coast: 3,
  /** Two sea zones. */
  sea: 4,
} as const;

/** Which provinces touch. The neighbours of p are neighbor[first[p]] up to neighbor[first[p + 1] - 1]. */
export interface Links {
  first: Uint32Array<ArrayBuffer>;
  neighbor: Uint16Array<ArrayBuffer>;
  kind: Uint8Array<ArrayBuffer>;
  /** Length of the shared border in km, or the width of the water for a strait. */
  km: Float32Array<ArrayBuffer>;
}

const RIVER_SHARE = 0.4;
/** Provinces that only touch at a corner still count as neighbours, with a short border. */
const CORNER_KM = 2;
const STRAIT_KM = 42;
/** A strait only helps where the way around by land is longer than this many provinces. */
const DETOUR = 9;

/** Finds the neighbours of every province. Land is 0 up to land - 1, then come `sea` zones, then lakes. */
export function buildLinks(cells: Uint16Array, land: number, sea: number, count: number, river: Uint8Array, grid: Grid): Links {
  const { width, height, rowKm, cellKm } = grid;
  const pairs = new Map<number, number>();
  let km = new Float64Array(1 << 16);
  let riverKm = new Float64Array(1 << 16);
  const touch = (a: number, b: number, length: number, wet: boolean) => {
    const key = a < b ? a * 65536 + b : b * 65536 + a;
    let n = pairs.get(key);
    if (n === undefined) {
      n = pairs.size;
      pairs.set(key, n);
      if (n === km.length) {
        const [more, moreRiver] = [new Float64Array(n * 2), new Float64Array(n * 2)];
        more.set(km);
        moreRiver.set(riverKm);
        km = more;
        riverKm = moreRiver;
      }
    }
    km[n] += length;
    if (wet) riverKm[n] += length;
  };
  const last = land + sea;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const a = cells[i];
      if (a >= last) continue;
      const right = x + 1 < width ? i + 1 : i + 1 - width;
      const b = cells[right];
      if (b !== a && b < last) touch(a, b, cellKm, river[i] > 0 || river[right] > 0);
      if (y + 1 === height) continue;
      const c = cells[i + width];
      if (c !== a && c < last) touch(a, c, rowKm[y], river[i] > 0 || river[i + width] > 0);
      // Land connects at corners too, as it does when provinces are made.
      const d = cells[right + width];
      if (d !== a && a < land && d < land) touch(a, d, 0, false);
      if (b !== c && b < land && c < land) touch(b, c, 0, false);
    }
  }

  const list: { a: number; b: number; kind: number; km: number }[] = [];
  for (const [key, n] of pairs) {
    const a = Math.floor(key / 65536);
    const b = key % 65536;
    const kind = a >= land ? LINK.sea : b >= land ? LINK.coast : riverKm[n] > RIVER_SHARE * km[n] && km[n] > 0 ? LINK.river : LINK.land;
    list.push({ a, b, kind, km: Math.max(CORNER_KM, km[n]) });
  }
  list.push(...findStraits(cells, land, list, grid));

  const first = new Uint32Array(count + 1);
  for (const { a, b } of list) {
    first[a + 1]++;
    first[b + 1]++;
  }
  for (let p = 0; p < count; p++) first[p + 1] += first[p];
  const at = first.slice();
  const links: Links = {
    first,
    neighbor: new Uint16Array(list.length * 2),
    kind: new Uint8Array(list.length * 2),
    km: new Float32Array(list.length * 2),
  };
  // Sorted by neighbour, so the order never depends on how the map was scanned.
  list.sort((x, y) => x.a - y.a || x.b - y.b);
  for (const { a, b, kind, km: length } of list) {
    for (const [from, to] of [[a, b], [b, a]]) {
      const n = at[from]++;
      links.neighbor[n] = to;
      links.kind[n] = kind;
      links.km[n] = length;
    }
  }
  return links;
}

/** Crossings over narrow water between coasts that have no short way around by land. */
function findStraits(cells: Uint16Array, land: number, borders: { a: number; b: number }[], grid: Grid) {
  const { width, height, rowKm, cellKm } = grid;
  const near: number[][] = Array.from({ length: land }, () => []);
  for (const { a, b } of borders) {
    if (a >= land || b >= land) continue;
    near[a].push(b);
    near[b].push(a);
  }
  const gaps = new Map<number, number>();
  const rows = Math.ceil(STRAIT_KM / cellKm) + 1;
  for (let y = 0, i = 0; y < height; y++) {
    const columns = Math.min(64, Math.ceil(STRAIT_KM / rowKm[y]) + 1);
    for (let x = 0; x < width; x++, i++) {
      const a = cells[i];
      if (a >= land) continue;
      const right = cells[x + 1 < width ? i + 1 : i + 1 - width];
      const left = cells[x > 0 ? i - 1 : i - 1 + width];
      const shore = right >= land || left >= land || (y + 1 < height && cells[i + width] >= land) || (y > 0 && cells[i - width] >= land);
      if (!shore) continue;
      for (let dy = 0; dy <= rows && y + dy < height; dy++) {
        for (let dx = dy === 0 ? 1 : -columns; dx <= columns; dx++) {
          const b = cells[(y + dy) * width + ((x + dx + width) % width)];
          if (b >= land || b === a) continue;
          const gap = Math.hypot(Math.max(0, Math.abs(dx) - 1) * rowKm[y], Math.max(0, dy - 1) * cellKm);
          if (gap > STRAIT_KM || gap === 0) continue;
          const key = a < b ? a * 65536 + b : b * 65536 + a;
          if (gap < (gaps.get(key) ?? Infinity)) gaps.set(key, gap);
        }
      }
    }
  }

  const isNear = (from: number, to: number) => {
    let edge = [from];
    const seen = new Set(edge);
    for (let step = 0; step < DETOUR; step++) {
      const next: number[] = [];
      for (const p of edge) {
        for (const q of near[p]) {
          if (q === to) return true;
          if (!seen.has(q)) {
            seen.add(q);
            next.push(q);
          }
        }
      }
      edge = next;
    }
    return false;
  };
  const straits: { a: number; b: number; kind: number; km: number }[] = [];
  for (const [key, gap] of [...gaps].sort((x, y) => x[1] - y[1] || x[0] - y[0])) {
    const a = Math.floor(key / 65536);
    const b = key % 65536;
    if (isNear(a, b)) continue;
    near[a].push(b);
    near[b].push(a);
    straits.push({ a, b, kind: LINK.strait, km: gap });
  }
  return straits;
}

/** The neighbours of a province of the given kinds. */
export function neighborsOf(links: Links, province: number, ...kinds: number[]): number[] {
  const out: number[] = [];
  for (let n = links.first[province]; n < links.first[province + 1]; n++) if (kinds.includes(links.kind[n])) out.push(links.neighbor[n]);
  return out;
}

export const hasNeighbor = (links: Links, province: number, other: number): boolean =>
  other !== NONE && links.neighbor.subarray(links.first[province], links.first[province + 1]).includes(other);
