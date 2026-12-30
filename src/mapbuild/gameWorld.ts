import type { NationData } from '../import/nationData.ts';
import type { Progress, TerrainData } from '../import/worldData.ts';
import { fbm3 } from '../shared/noise.ts';
import { type Endowment, measureEndowment } from './economy.ts';
import { Grid, NONE } from './grid.ts';
import { landQuality } from './landQuality.ts';
import { buildLinks, LINK } from './links.ts';
import { fitName, type FitOptions, type NameShape, nameWidth } from './nameFit.ts';
import { nationColors, type Rgb } from './nationColors.ts';
import { partition } from './partition.ts';
import { labelPlaces, type NamedPlace } from './placeLabels.ts';
import { findCoasts, listCells, measureProvinces, mergeCells, type Provinces, provinceCount, TERRAINS } from './provinces.ts';
import { buildRivers, type Rivers } from './rivers.ts';
import { buildSeas } from './seas.ts';
import { buildStates } from './states.ts';
import { provinceTerrain } from './terrain.ts';

export interface NationInfo {
  name: string;
  government: string;
  color: Rgb;
  /** Position in the list of cities, or -1. */
  capital: number;
  /** The city it is run from while the capital is occupied, or -1 or nothing. */
  seat?: number;
  states: number[];
  areaKm2: number;
  /** TWC's score from 0 to 100. */
  wealth: number;
  label: NameShape;
}

export interface StateInfo {
  name: string;
  /** What the nation calls it: province, county, march... */
  kind: string;
  /** Owner when the game starts, or NONE. */
  nation: number;
  provinces: number[];
  /** Largest first. */
  cities: number[];
  areaKm2: number;
  wealth: number;
  label: NameShape;
}

export interface CityInfo {
  name: string;
  lon: number;
  lat: number;
  /** 0 village, 1 town, 2 metropolis, 3 major, 4 capital, 5 megalopolis, 6 capital and megalopolis, 7 outpost. */
  tier: number;
  /** TWC's score of how good the place is, about 0 to 1. */
  score: number;
  province: number;
  state: number;
  nation: number;
}

/** The world as the game sees it: provinces, states, nations and cities. Only god powers change its land. */
export interface GameWorld {
  width: number;
  height: number;
  /** Province of every grid cell. */
  cells: Uint16Array<ArrayBuffer>;
  provinces: Provinces;
  states: StateInfo[];
  nations: NationInfo[];
  cities: CityInfo[];
  /** Named seas, mountains, deserts and so on. */
  places: NamedPlace[];
  /** Position in `places` of the water each sea zone and lake belongs to, or NONE. Starts at the first sea zone. */
  waterPlace: Uint16Array<ArrayBuffer>;
  rivers: Omit<Rivers, 'cells'>;
  endowment: Endowment;
}

/** Province size where nobody can live, and on the best farmland. */
const EMPTY_KM2 = 17_000;
const CROWDED_KM2 = 8_000;
const IMPORTANCE = [0, 1, 2, 3, 5, 4, 6, 0];
const MAJOR_CITY = 3;
const TYPICAL_WEALTH = 35;
/** About how many screen pixels span a radian of the planet when capitals first show. */
const CAPITAL_ZOOM = 600;
const NATION_NAME = { min: 0.0036, max: 0.085, stretch: 2.1 };
/** State names are written compactly and never lie steeply, so that they read as words. */
const STATE_NAME = { min: 0.0016, max: 0.0085, stretch: 1, tilt: Math.PI / 4, curve: 0.5 };

/** Turns a finished TWC world into provinces, states and nations. */
export function buildGameWorld(terrain: TerrainData, data: NationData, progress: Progress = () => {}): GameWorld {
  const { heightKm, width, height } = terrain;
  const grid = new Grid(width, height, terrain.radiusKm);
  progress(66, 'Following the rivers');
  const rivers = buildRivers(data.rivers, grid);
  const uneven = unevenGround(heightKm, grid);
  const { cells: stateCells, states: seeds } = buildStates(data, heightKm, rivers.cells, uneven, grid);
  const quality = landQuality(terrain, data, grid);

  progress(70, 'Drawing the provinces');
  const target = quality.map((q) => EMPTY_KM2 - (EMPTY_KM2 - CROWDED_KM2) * Math.min(1, q * 1.6));
  const importance = (i: number) => IMPORTANCE[data.cities[i].tier] + data.cities[i].score;
  const byImportance = data.cities.map((_, i) => i).sort((a, b) => importance(b) - importance(a) || a - b);
  const cut = partition({
    grid, group: stateCells, target, heightKm, river: rivers.cells, uneven,
    centers: byImportance.map((i) => data.cities[i].cell),
  });

  progress(78, 'Dividing the seas');
  const seas = buildSeas(heightKm, grid, terrain.radiusKm);
  const counts = { land: cut.group.length, sea: seas.zones, lakes: seas.lakes };
  const count = provinceCount(counts);
  if (count >= NONE) throw new Error('This world has more provinces than the game can handle.');
  const cells = mergeCells(cut.part, counts.land, seas.cells);

  progress(84, 'Finding neighbours');
  const links = buildLinks(cells, counts.land, counts.sea, count, rivers.cells, grid);
  const { areaKm2, center } = measureProvinces(cells, count, grid);
  const provinceState = new Uint16Array(count).fill(NONE);
  cut.group.forEach((state, p) => (provinceState[p] = state));

  const cities = data.cities.map((c): CityInfo => {
    const province = cells[c.cell];
    const state = provinceState[province];
    return { name: c.name, lon: c.lon, lat: c.lat, tier: c.tier, score: c.score, province, state, nation: seeds[state].nation };
  });
  progress(88, 'Shaping the terrain');
  const urban = new Set(cities.filter((c) => c.tier >= MAJOR_CITY && c.tier < 7).map((c) => c.province));
  const kinds = new Uint8Array(count).fill(TERRAINS.indexOf('lake'));
  kinds.set(provinceTerrain(cells, counts.land, urban, quality, terrain, data, grid));
  kinds.fill(TERRAINS.indexOf('sea'), counts.land, counts.land + counts.sea);
  const provinces: Provinces = {
    ...counts, state: provinceState, terrain: kinds, areaKm2, center, coastal: findCoasts(links, counts.land), links,
  };

  progress(92, 'Writing names on the map');
  const fitter = new NameFitter(cells, provinces, grid);
  const states = seeds.map(({ region, ...seed }): StateInfo => ({
    ...seed, provinces: [], cities: [], areaKm2: 0, wealth: (region > 0 && data.regionWealth?.[region]) || -1, label: null!,
  }));
  for (let p = 0; p < counts.land; p++) {
    states[provinceState[p]].provinces.push(p);
    states[provinceState[p]].areaKm2 += areaKm2[p];
  }
  for (const i of byImportance) states[cities[i].state].cities.push(i);
  const nations = data.nations.map((n): NationInfo => ({
    name: n.name, government: n.government, color: [128, 128, 128], capital: -1, states: [], areaKm2: 0,
    wealth: data.nationWealth && data.nationWealth[n.id] >= 0 ? data.nationWealth[n.id] : TYPICAL_WEALTH, label: null!,
  }));
  states.forEach((s, i) => {
    s.label = fitter.state(s.name, s.provinces, s.cities.map((c) => cities[c]));
    const nation = nations[s.nation];
    if (s.wealth < 0) s.wealth = nation?.wealth ?? 0;
    if (!nation) return;
    nation.states.push(i);
    nation.areaKm2 += s.areaKm2;
  });
  for (const i of byImportance) {
    const nation = nations[cities[i].nation];
    if (nation && nation.capital < 0) nation.capital = i;
  }
  nations.forEach((n, i) => {
    n.label = fitter.nation(n.name, n.states.flatMap((s) => states[s].provinces), cities.filter((c) => c.nation === i));
  });
  nationColors(nations.map((n) => n.name), nations.map((n) => n.areaKm2), nearbyNations(provinces, states, nations.length))
    .forEach((color, i) => (nations[i].color = color));

  return {
    width, height, cells, provinces, states, nations, cities, places: labelPlaces(data, terrain.radiusKm),
    waterPlace: nameWaters(cells, counts.land, count, data, grid),
    rivers: { points: rivers.points, start: rivers.start },
    endowment: measureEndowment(stateCells, states.length, quality, data, grid),
  };
}

/** Finds places for names on the map. The game uses it again whenever borders move. */
export class NameFitter {
  private readonly provinces: Provinces;
  private readonly grid: Grid;
  private readonly own: ReturnType<typeof listCells>;

  constructor(cells: Uint16Array, provinces: Provinces, grid: Grid) {
    this.provinces = provinces;
    this.grid = grid;
    this.own = listCells(cells, provinces.land);
  }

  private cellsOf(list: number[]): number[] {
    const { cells, start } = this.own;
    return list.flatMap((p) => Array.from(cells.subarray(start[p], start[p + 1])));
  }

  state(name: string, land: number[], cities: CityInfo[]): NameShape {
    const { provinces } = largestPart(land, this.provinces, this.provinces.areaKm2);
    return fitClearOfCities(this.cellsOf(provinces), nameWidth(name, false), this.grid, STATE_NAME, cities, 0.6);
  }

  nation(name: string, land: number[], cities: CityInfo[]): NameShape {
    const { areaKm2 } = this.provinces;
    const main = largestPart(land, this.provinces, areaKm2);
    // A nation of many islands gets one name across all of them.
    const scattered = main.areaKm2 < 0.55 * land.reduce((sum, p) => sum + areaKm2[p], 0);
    // Its name keeps clear of the larger cities, which show while the name does.
    const large = cities.filter((c) => c.tier >= MAJOR_CITY && c.tier < 7);
    return fitClearOfCities(this.cellsOf(scattered ? land : main.provinces), nameWidth(name, true), this.grid, { ...NATION_NAME, bridge: scattered }, large, 0.75);
  }
}

/**
 * Places a name clear of the marks and names of cities, unless that would cost much of its size: it must keep
 * more than the share `keep` of the size it could have without the cities.
 */
export function fitClearOfCities(
  cells: number[], width: number, grid: Grid, options: FitOptions, cities: Pick<CityInfo, 'name' | 'lon' | 'lat'>[], keep: number,
): NameShape {
  const best = fitName(cells, width, grid, options);
  if (cities.length === 0) return best;
  // A city's name is about as large as the letters of this name, or smaller, when the two first show together.
  const letter = Math.min(best.size, 10 / CAPITAL_ZOOM);
  // A city's mark sits on its place, and its name is written to the right of it.
  const avoid = cities.map(({ lon, lat, name }) => ({
    lon, lat, west: 0.6 * letter, east: (0.75 + 0.5 * name.length) * letter, south: 0.6 * letter, north: 0.6 * letter,
  }));
  // Moving aside must not turn the name more upright than it was, or than a gentle slope.
  const tilt = Math.min(options.tilt ?? Math.PI / 2, Math.max(Math.abs(best.angle), Math.PI / 6) + 0.1);
  const clear = fitName(cells, width, grid, { ...options, avoid, tilt });
  return clear.size > Math.max(options.min, keep * best.size) ? clear : best;
}

/** Random bumps of about 1, so that borders on plains wander a little. */
function unevenGround(heightKm: Float32Array, grid: Grid): Float32Array {
  const out = new Float32Array(grid.size);
  for (let i = 0; i < grid.size; i++) {
    if (heightKm[i] <= 0) continue;
    const [x, y, z] = grid.vec(i);
    out[i] = Math.max(0.35, 1 + 0.9 * fbm3(x * 78, y * 78, z * 78, 3, 77));
  }
  return out;
}

/** The largest group of provinces that are connected by land or a strait. */
export function largestPart(list: number[], { links }: Pick<Provinces, 'links'>, areaKm2: Float32Array): { provinces: number[]; areaKm2: number } {
  const left = new Set(list);
  let best = { provinces: list.slice(0, 1), areaKm2: 0 };
  for (const start of list) {
    if (!left.delete(start)) continue;
    const part = [start];
    let area = 0;
    for (const p of part) {
      area += areaKm2[p];
      for (let n = links.first[p]; n < links.first[p + 1]; n++) {
        if (links.kind[n] <= LINK.strait && left.delete(links.neighbor[n])) part.push(links.neighbor[n]);
      }
    }
    if (area > best.areaKm2) best = { provinces: part, areaKm2: area };
  }
  return best;
}

/** For every nation, those it borders on land, across a strait, or across one sea zone. */
function nearbyNations({ links, land, sea, state }: Provinces, states: StateInfo[], count: number): Set<number>[] {
  const near = Array.from({ length: count }, () => new Set<number>());
  const nationOf = (p: number) => (p < land ? states[state[p]].nation : NONE);
  for (let p = 0; p < land + sea; p++) {
    const around = new Set([nationOf(p)]);
    for (let n = links.first[p]; n < links.first[p + 1]; n++) around.add(nationOf(links.neighbor[n]));
    around.delete(NONE);
    const list = [...around];
    // Around land only the owner's own neighbours count; around a sea zone everyone on its shores does.
    const from = p < land ? [nationOf(p)].filter((n) => n !== NONE) : list;
    for (const a of from) for (const b of list) if (a !== b) near[a].add(b), near[b].add(a);
  }
  return near;
}

/** Finds which named sea or lake every sea zone and lake belongs to. */
function nameWaters(cells: Uint16Array, land: number, count: number, data: NationData, grid: Grid): Uint16Array<ArrayBuffer> {
  const out = new Uint16Array(count - land).fill(NONE);
  if (!data.waters) return out;
  const { width, height, map } = data.waters;
  const votes = Array.from(out, () => new Map<number, number>());
  for (let i = 0; i < cells.length; i += 2) {
    if (cells[i] < land) continue;
    const y = Math.floor(i / grid.width);
    const name = map[Math.floor((y * height) / grid.height) * width + Math.floor(((i - y * grid.width) * width) / grid.width)];
    if (name > 0) votes[cells[i] - land].set(name - 1, (votes[cells[i] - land].get(name - 1) ?? 0) + 1);
  }
  votes.forEach((v, w) => {
    let most = 0;
    for (const [place, n] of v) if (n > most) [most, out[w]] = [n, place];
  });
  return out;
}
