import { GROUND } from '../content/forces.ts';
import { NONE } from '../mapbuild/grid.ts';
import { LINK } from '../mapbuild/links.ts';
import { TERRAINS } from '../mapbuild/provinces.ts';
import { distanceKm, type SimMap } from './map.ts';

const SPEED = TERRAINS.map((t) => GROUND[t].speed);
/** A ship covers ground this many times faster than people on foot. */
export const SEA_SPEED = 6;

/** A heap of provinces, cheapest first. Ties go to the lower number, so results never depend on chance. */
class Heap {
  private readonly items: number[] = [];
  private readonly costs: number[] = [];
  get size(): number {
    return this.items.length;
  }
  clear(): void {
    this.items.length = 0;
    this.costs.length = 0;
  }
  push(item: number, cost: number): void {
    const { items, costs } = this;
    let i = items.length;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (costs[up] < cost || (costs[up] === cost && items[up] <= item)) break;
      items[i] = items[up];
      costs[i] = costs[up];
      i = up;
    }
    items[i] = item;
    costs[i] = cost;
  }
  /** Takes out the cheapest item. Its cost is left in `cost`. */
  cost = 0;
  pop(): number {
    const { items, costs } = this;
    const top = items[0];
    this.cost = costs[0];
    const item = items.pop()!;
    const cost = costs.pop()!;
    const n = items.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let k = 2 * i + 1;
        if (k >= n) break;
        if (k + 1 < n && (costs[k + 1] < costs[k] || (costs[k + 1] === costs[k] && items[k + 1] < items[k]))) k++;
        if (cost < costs[k] || (cost === costs[k] && item <= items[k])) break;
        items[i] = items[k];
        costs[i] = costs[k];
        i = k;
      }
      items[i] = item;
      costs[i] = cost;
    }
    return top;
  }
}

/** Finds ways across the map. Keeps its work space, so asking often is cheap. */
export class Paths {
  private readonly map: SimMap;
  private readonly cost: Float32Array;
  private readonly from: Uint16Array;
  private readonly seen: Uint32Array;
  private readonly heap = new Heap();
  private readonly queue: Uint16Array;
  private stamp = 0;
  private readonly voyages = new Map<number, number[] | null>();
  /** Numbers the seas that are not connected to each other, from 1 up. A coast has the number of its sea, other land 0. */
  readonly water: Uint16Array;

  constructor(map: SimMap) {
    this.map = map;
    this.cost = new Float32Array(map.waterEnd);
    this.from = new Uint16Array(map.waterEnd);
    this.seen = new Uint32Array(map.waterEnd);
    this.queue = new Uint16Array(map.waterEnd);
    this.water = this.waters();
  }

  private waters(): Uint16Array {
    const { first, neighbor, kind, land, waterEnd } = this.map;
    const { queue } = this;
    const water = new Uint16Array(waterEnd);
    let count = 0;
    for (let start = land; start < waterEnd; start++) {
      if (water[start] > 0) continue;
      water[start] = ++count;
      queue[0] = start;
      for (let i = 0, end = 1; i < end; i++) {
        for (let n = first[queue[i]]; n < first[queue[i] + 1]; n++) {
          const q = neighbor[n];
          if (kind[n] !== LINK.sea || water[q] > 0) continue;
          water[q] = count;
          queue[end++] = q;
        }
      }
    }
    for (let p = 0; p < land; p++) {
      for (let n = first[p]; n < first[p + 1] && water[p] === 0; n++) if (kind[n] === LINK.coast) water[p] = water[neighbor[n]];
    }
    return water;
  }

  /**
   * The quickest way over land from one province to another, without the first one. Every province on the way must be
   * controlled by a nation in `open`, except for the goal. Null when there is none.
   */
  route(start: number, goal: number, controller: Uint16Array, open: Uint8Array): number[] | null {
    return this.search(start, goal, controller, open);
  }

  /** The way between two sea zones, with both of them. The sea never changes, so every answer is kept. */
  sail(start: number, goal: number): number[] | null {
    const key = start * 65536 + goal;
    let way = this.voyages.get(key);
    if (way === undefined) {
      const found = this.search(start, goal, null, null);
      way = found && [start, ...found];
      this.voyages.set(key, way);
    }
    return way;
  }

  /** Over open land, or over the sea when no controllers are given. */
  private search(start: number, goal: number, controller: Uint16Array | null, open: Uint8Array | null): number[] | null {
    if (start === goal) return [];
    const { map, cost, from, seen, heap } = this;
    const { first, neighbor, kind, km, terrain, vec, radiusKm } = map;
    const stamp = ++this.stamp;
    heap.clear();
    seen[start] = stamp;
    cost[start] = 0;
    heap.push(start, 0);
    while (heap.size > 0) {
      const p = heap.pop();
      if (p === goal) {
        const path = [];
        for (let q = goal; q !== start; q = from[q]) path.push(q);
        return path.reverse();
      }
      const done = cost[p];
      // Skip old entries that a shorter way has replaced.
      if (heap.cost > done + distanceKm(vec, radiusKm, p, goal) + 0.01) continue;
      for (let n = first[p]; n < first[p + 1]; n++) {
        const q = neighbor[n];
        let step = km[n];
        if (controller) {
          if (kind[n] > LINK.strait || (q !== goal && !open![controller[q]])) continue;
          step /= SPEED[terrain[q]];
        } else if (kind[n] !== LINK.sea) continue;
        const total = Math.fround(done + step);
        if (seen[q] === stamp && cost[q] <= total) continue;
        seen[q] = stamp;
        cost[q] = total;
        from[q] = p;
        heap.push(q, total + distanceKm(vec, radiusKm, q, goal));
      }
    }
    return null;
  }

  /** Numbers the pieces of connected land that these nations hold, from 1 up. Everything else is 0. */
  zones(controller: Uint16Array, open: Uint8Array): Uint16Array {
    const { first, neighbor, kind, land } = this.map;
    const zone = new Uint16Array(land);
    const { queue } = this;
    let count = 0;
    for (let start = 0; start < land; start++) {
      if (zone[start] > 0 || !open[controller[start]]) continue;
      zone[start] = ++count;
      queue[0] = start;
      for (let i = 0, end = 1; i < end; i++) {
        const p = queue[i];
        for (let n = first[p]; n < first[p + 1]; n++) {
          const q = neighbor[n];
          if (kind[n] > LINK.strait || zone[q] > 0 || !open[controller[q]]) continue;
          zone[q] = count;
          queue[end++] = q;
        }
      }
    }
    return zone;
  }

  /**
   * Spreads out from many places at once and writes how hard every land province is to reach into `out`
   * (Infinity where nothing gets through). `out` holds the starting costs and Infinity elsewhere. Only land of `busy`
   * nations counts.
   */
  flood(out: Float32Array, controller: Uint16Array, friends: Uint8Array, nations: number, ease: Float32Array, busy: Uint8Array): void {
    const { first, neighbor, kind, km, land } = this.map;
    const { heap } = this;
    heap.clear();
    for (let p = 0; p < land; p++) if (out[p] < Infinity && busy[controller[p]]) heap.push(p, out[p]);
    while (heap.size > 0) {
      const p = heap.pop();
      if (heap.cost > out[p]) continue;
      const row = controller[p] === NONE ? -1 : controller[p] * nations;
      if (row < 0) continue;
      for (let n = first[p]; n < first[p + 1]; n++) {
        const q = neighbor[n];
        if (kind[n] > LINK.strait || controller[q] === NONE || !friends[row + controller[q]]) continue;
        const total = Math.fround(out[p] + km[n] * ease[q]);
        if (total >= out[q]) continue;
        out[q] = total;
        heap.push(q, total);
      }
    }
  }
}
