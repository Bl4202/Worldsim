import type { NationData, TwcNation } from '../import/nationData.ts';
import { Grid, NONE } from './grid.ts';
import { partition } from './partition.ts';

export interface StateSeed {
  name: string;
  /** What the nation calls it: province, county, march... */
  kind: string;
  /** Position in the list of nations, or NONE for land nobody owns. */
  nation: number;
  /** The number of TWC's region, or 0 when the game made this state. */
  region: number;
}

export interface StateMap {
  /** State of every cell, or NONE at sea. */
  cells: Uint16Array<ArrayBuffer>;
  states: StateSeed[];
}

/** States made by the game are about as large as TWC's own regions. */
const SPLIT_KM2 = 110_000;
const WILD_KM2 = 260_000;

/** TWC's regions become the states. Land without a region is cut into states here. */
export function buildStates(
  data: NationData, heightKm: Float32Array, river: Uint8Array, uneven: Float32Array, grid: Grid,
): StateMap {
  const { nationMap, regionMap, nations, regions } = data;
  const nationIndex = new Map(nations.map((n, i) => [n.id, i]));
  const cells = new Uint16Array(grid.size).fill(NONE);
  const states: StateSeed[] = [];

  const stateOfRegion = new Map<number, number>();
  const group = new Uint16Array(grid.size).fill(NONE);
  const wild = nations.length;
  let missing = 0;
  for (let i = 0; i < grid.size; i++) {
    if (heightKm[i] <= 0) continue;
    const nation = nationIndex.get(nationMap[i]) ?? wild;
    const region = regionMap && nation !== wild ? regionMap[i] : 0;
    if (region > 0) {
      let state = stateOfRegion.get(region);
      if (state === undefined) {
        const info = regions.find((r) => r.id === region)!;
        state = states.push({ name: info.name, kind: info.kind, nation, region }) - 1;
        stateOfRegion.set(region, state);
      }
      cells[i] = state;
    } else {
      group[i] = nation;
      missing++;
    }
  }
  if (missing > 0) {
    const target = new Float32Array(grid.size);
    for (let i = 0; i < grid.size; i++) target[i] = group[i] === wild ? WILD_KM2 : SPLIT_KM2;
    const cities = data.cities.filter((c) => c.tier >= 1 && group[c.cell] !== NONE).sort((a, b) => importance(b) - importance(a));
    const cut = partition({ grid, group, target, heightKm, river, uneven, centers: cities.map((c) => c.cell) });
    const first = states.length;
    for (let i = 0; i < grid.size; i++) if (cut.part[i] !== NONE) cells[i] = first + cut.part[i];
    const names = nameParts(data, cut.part, cut.group, grid);
    cut.group.forEach((nation, part) => {
      const owned = nation !== wild;
      states.push({ name: names[part], kind: owned ? 'province' : 'wilderness', nation: owned ? nation : NONE, region: 0 });
    });
  }
  return orderByNation(cells, states);
}

const importance = (c: { tier: number; score: number }) => [0, 1, 2, 3, 5, 4, 6, 0][c.tier] + c.score;

/** Names a new state after its main city, or after where it lies in its nation. */
function nameParts(data: NationData, part: Uint16Array, group: number[], grid: Grid): string[] {
  const names = new Array<string>(group.length).fill('');
  for (const c of [...data.cities].sort((a, b) => importance(b) - importance(a))) {
    const p = part[c.cell];
    if (p !== NONE && !names[p]) names[p] = c.name;
  }
  const middle = new Map<number, [x: number, y: number, n: number]>();
  const ofPart = group.map(() => [0, 0, 0]);
  for (let i = 0; i < part.length; i += 3) {
    if (part[i] === NONE) continue;
    const [lon, lat] = grid.place(i);
    for (const sum of [ofPart[part[i]], middle.get(group[part[i]]) ?? middle.set(group[part[i]], [0, 0, 0]).get(group[part[i]])!]) {
      sum[0] += lon;
      sum[1] += lat;
      sum[2]++;
    }
  }
  const used = new Set(names);
  return names.map((name, p) => {
    if (name) return name;
    const nation: TwcNation | undefined = data.nations[group[p]];
    const [x, y, n] = middle.get(group[p]) ?? [0, 0, 1];
    const [px, py, pn] = ofPart[p];
    const direction = Math.round(Math.atan2(py / (pn || 1) - y / n, px / (pn || 1) - x / n) / (Math.PI / 4));
    const side = ['Eastern', 'Northeastern', 'Northern', 'Northwestern', 'Western', 'Southwestern', 'Southern', 'Southeastern'][(direction + 8) % 8];
    const base = `${side} ${nation?.name ?? 'Wilds'}`;
    let unique = base;
    for (let k = 2; used.has(unique); k++) unique = `${base} ${k}`;
    used.add(unique);
    return unique;
  });
}

/** Numbers the states nation by nation. */
function orderByNation(cells: Uint16Array<ArrayBuffer>, states: StateSeed[]): StateMap {
  const order = states.map((_, i) => i).sort((a, b) => states[a].nation - states[b].nation || a - b);
  const number = new Uint16Array(states.length);
  order.forEach((old, n) => (number[old] = n));
  for (let i = 0; i < cells.length; i++) if (cells[i] !== NONE) cells[i] = number[cells[i]];
  return { cells, states: order.map((old) => states[old]) };
}
