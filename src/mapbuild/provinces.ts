import { type Grid, NONE } from './grid.ts';
import { LINK, type Links } from './links.ts';

/** Kinds of ground. The order is saved in games, so new ones go at the end. */
export const TERRAINS = ['plains', 'forest', 'jungle', 'marsh', 'hills', 'mountains', 'desert', 'tundra', 'ice', 'urban', 'sea', 'lake'] as const;
export type Terrain = (typeof TERRAINS)[number];

/** The smallest areas on the map. Land provinces come first, then sea zones, then lakes. */
export interface Provinces {
  land: number;
  sea: number;
  lakes: number;
  /** State of a land province; NONE on water. */
  state: Uint16Array<ArrayBuffer>;
  /** Position in TERRAINS. */
  terrain: Uint8Array<ArrayBuffer>;
  areaKm2: Float32Array<ArrayBuffer>;
  /** Longitude and latitude of a place well inside each province. */
  center: Float32Array<ArrayBuffer>;
  /** 1 for land that touches navigable water. */
  coastal: Uint8Array<ArrayBuffer>;
  links: Links;
}

export const provinceCount = (p: Pick<Provinces, 'land' | 'sea' | 'lakes'>): number => p.land + p.sea + p.lakes;

/** Puts land provinces and waters on one map: lakes come after sea zones, which come after land. */
export function mergeCells(landCells: Uint16Array<ArrayBuffer>, land: number, water: Uint16Array): Uint16Array<ArrayBuffer> {
  for (let i = 0; i < landCells.length; i++) if (landCells[i] === NONE) landCells[i] = land + water[i];
  return landCells;
}

/** Area of every province, and the cell of each that lies farthest from its borders. */
export function measureProvinces(cells: Uint16Array, count: number, grid: Grid): { areaKm2: Float32Array<ArrayBuffer>; center: Float32Array<ArrayBuffer> } {
  const { width, height, size } = grid;
  const areaKm2 = new Float32Array(count);
  const depth = depthInside(cells, grid);
  const best = new Int32Array(count).fill(-1);
  for (let y = 0, i = 0; y < height; y++) {
    const area = grid.areaKm2[y];
    for (let x = 0; x < width; x++, i++) {
      const p = cells[i];
      areaKm2[p] += area;
      if (best[p] < 0 || depth[i] > depth[best[p]]) best[p] = i;
    }
  }
  const center = new Float32Array(count * 2);
  for (let p = 0; p < count; p++) if (best[p] >= 0 && best[p] < size) center.set(grid.place(best[p]), p * 2);
  return { areaKm2, center };
}

/** Distance in km from every cell to the edge of its area. */
export function depthInside(cells: Uint16Array, grid: Grid): Float32Array {
  const { width, height, size, rowKm, cellKm } = grid;
  const depth = new Float32Array(size).fill(1e9);
  const relax = (i: number, j: number, km: number) => {
    const d = cells[j] === cells[i] ? depth[j] + km : km * 0.5;
    if (d < depth[i]) depth[i] = d;
  };
  // Two sweeps there and back. The second pair carries distances across the edge where the map wraps around.
  for (let sweep = 0; sweep < 4; sweep++) {
    const up = sweep % 2 === 0;
    for (let row = 0; row < height; row++) {
      const y = up ? row : height - 1 - row;
      const ny = up ? y - 1 : y + 1;
      const inside = ny >= 0 && ny < height;
      const side = rowKm[y];
      const corner = Math.hypot(side, cellKm);
      for (let column = 0; column < width; column++) {
        const x = up ? column : width - 1 - column;
        const i = y * width + x;
        const left = x === 0 ? width - 1 : x - 1;
        const right = x === width - 1 ? 0 : x + 1;
        relax(i, y * width + (up ? left : right), side);
        if (!inside) continue;
        relax(i, ny * width + x, cellKm);
        relax(i, ny * width + left, corner);
        relax(i, ny * width + right, corner);
      }
    }
  }
  return depth;
}

export function findCoasts(links: Links, land: number): Uint8Array<ArrayBuffer> {
  const coastal = new Uint8Array(land);
  for (let p = 0; p < land; p++) {
    for (let n = links.first[p]; n < links.first[p + 1]; n++) if (links.kind[n] === LINK.coast) coastal[p] = 1;
  }
  return coastal;
}

/** Cells of the land provinces: those of p are cells[start[p]] up to cells[start[p + 1] - 1]. */
export function listCells(cells: Uint16Array, land: number): { start: Uint32Array<ArrayBuffer>; cells: Int32Array<ArrayBuffer> } {
  const start = new Uint32Array(land + 1);
  for (const p of cells) if (p < land) start[p + 1]++;
  for (let p = 0; p < land; p++) start[p + 1] += start[p];
  const at = start.slice();
  const list = new Int32Array(start[land]);
  for (let i = 0; i < cells.length; i++) if (cells[i] < land) list[at[cells[i]]++] = i;
  return { start, cells: list };
}
