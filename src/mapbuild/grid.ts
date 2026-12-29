import { latOfRow, lonLatToVec, lonOfColumn, rowAreasKm2 } from '../shared/geo.ts';

/** Marks "no state", "no nation" and so on in arrays of 16-bit numbers. */
export const NONE = 0xffff;

/** Sizes of the cells of the world grid, which wraps around from west to east. */
export class Grid {
  readonly width: number;
  readonly height: number;
  readonly size: number;
  /** North to south size of every cell in km. */
  readonly cellKm: number;
  /** East to west size of a cell in km, per row. */
  readonly rowKm: Float64Array;
  /** Area of a cell in km2, per row. */
  readonly areaKm2: Float64Array;

  constructor(width: number, height: number, radiusKm: number) {
    this.width = width;
    this.height = height;
    this.size = width * height;
    this.cellKm = (Math.PI * radiusKm) / height;
    this.areaKm2 = rowAreasKm2(width, height, radiusKm);
    this.rowKm = this.areaKm2.map((area) => area / this.cellKm);
  }

  place(cell: number): [lon: number, lat: number] {
    const y = Math.floor(cell / this.width);
    return [lonOfColumn(cell - y * this.width, this.width), latOfRow(y, this.height)];
  }

  vec(cell: number): [number, number, number] {
    return lonLatToVec(...this.place(cell));
  }
}

/** Connected areas of a grid. The cells of area `a` are cells[start[a]] up to cells[start[a + 1] - 1]. */
export interface Pieces {
  cells: Int32Array;
  start: number[];
  /** Number of the connected area of each cell, or -1. */
  of: Int32Array;
  areaKm2: number[];
}

/** Finds connected areas of cells with the same group. Corners connect only when `corners` is true. */
export function findPieces(grid: Grid, group: Uint16Array, corners: boolean): Pieces {
  const { width, height, size, areaKm2 } = grid;
  const of = new Int32Array(size).fill(-1);
  let used = 0;
  for (let i = 0; i < size; i++) if (group[i] !== NONE) used++;
  const cells = new Int32Array(used);
  const start = [0];
  const areas: number[] = [];
  let end = 0;
  for (let s = 0; s < size; s++) {
    if (group[s] === NONE || of[s] >= 0) continue;
    const g = group[s];
    const piece = areas.length;
    let area = 0;
    let at = end;
    cells[end++] = s;
    of[s] = piece;
    while (at < end) {
      const i = cells[at++];
      const y = (i / width) | 0;
      const x = i - y * width;
      area += areaKm2[y];
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (!corners && dx !== 0 && dy !== 0) continue;
          const nx = x + dx;
          const j = ny * width + (nx < 0 ? width - 1 : nx === width ? 0 : nx);
          if (of[j] < 0 && group[j] === g) {
            of[j] = piece;
            cells[end++] = j;
          }
        }
      }
    }
    areas.push(area);
    start.push(end);
  }
  return { cells, start, of, areaKm2: areas };
}

/** A queue that always gives back the smallest key first. */
export class MinHeap {
  size = 0;
  /** Key of the item that pop() returned last. */
  key = 0;
  private keys = new Float32Array(1 << 16);
  private items = new Int32Array(1 << 16);

  push(key: number, item: number): void {
    if (this.size === this.keys.length) this.grow();
    const { keys, items } = this;
    let i = this.size++;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (keys[up] <= key) break;
      keys[i] = keys[up];
      items[i] = items[up];
      i = up;
    }
    keys[i] = key;
    items[i] = item;
  }

  pop(): number {
    const { keys, items } = this;
    const top = items[0];
    this.key = keys[0];
    const n = --this.size;
    const key = keys[n];
    const item = items[n];
    let i = 0;
    for (;;) {
      let down = 2 * i + 1;
      if (down >= n) break;
      if (down + 1 < n && keys[down + 1] < keys[down]) down++;
      if (keys[down] >= key) break;
      keys[i] = keys[down];
      items[i] = items[down];
      i = down;
    }
    keys[i] = key;
    items[i] = item;
    return top;
  }

  private grow(): void {
    const keys = new Float32Array(this.keys.length * 2);
    const items = new Int32Array(this.items.length * 2);
    keys.set(this.keys);
    items.set(this.items);
    this.keys = keys;
    this.items = items;
  }
}
