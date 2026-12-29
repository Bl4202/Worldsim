import type { Mineral, NationData } from '../import/nationData.ts';
import type { GameWorld } from './gameWorld.ts';
import type { Grid } from './grid.ts';

/** Raw materials. The first seven supply war industry; copper and gold are for trade and later electronics. */
export const RESOURCES = ['steel', 'coal', 'oil', 'aluminium', 'rubber', 'tungsten', 'chromium', 'copper', 'gold'] as const;
export type Resource = (typeof RESOURCES)[number];

const FROM_MINERAL: Partial<Record<Resource, Mineral>> = {
  steel: 'iron', coal: 'coal', oil: 'hydrocarbons', aluminium: 'bauxite', tungsten: 'tin_tungsten', chromium: 'nickel_pge', copper: 'copper', gold: 'gold',
};
/** Deposits below this score are not worth mining. */
const POOR_DEPOSIT = 45;

/** How good each state's land is and how much lies under it. These never change with the date. */
export interface Endowment {
  /** Land area weighted by how many people it can feed, in km2 of the best farmland. */
  farmland: Float64Array<ArrayBuffer>;
  /** Size of the deposits: RESOURCES.length numbers per state. */
  deposits: Float64Array<ArrayBuffer>;
}

/** Everything about a world's people and industry on the day a game starts. */
export interface Economy {
  year: number;
  /** Per state. */
  population: Float64Array<ArrayBuffer>;
  infrastructure: Uint8Array<ArrayBuffer>;
  civilian: Uint8Array<ArrayBuffer>;
  military: Uint8Array<ArrayBuffer>;
  dockyards: Uint8Array<ArrayBuffer>;
  /** Room for factories. */
  slots: Uint8Array<ArrayBuffer>;
  /** Yearly output: RESOURCES.length numbers per state. */
  resources: Uint16Array<ArrayBuffer>;
  /** Per city. */
  cityPopulation: Float64Array<ArrayBuffer>;
  victoryPoints: Uint8Array<ArrayBuffer>;
}

/** Values at known years; the years between follow by even growth. */
type Timeline = readonly (readonly [year: number, value: number])[];
export const PEOPLE: Timeline = [[1850, 0.57], [1885, 0.68], [1914, 0.82], [1936, 1], [1950, 1.15], [1970, 1.68], [1985, 2.2], [2010, 3.16], [2035, 4.05], [2050, 4.4]];
const IN_CITIES: Timeline = [[1850, 0.045], [1900, 0.09], [1936, 0.13], [1970, 0.2], [2010, 0.28], [2050, 0.34]];
export const FACTORIES: Timeline = [[1850, 130], [1885, 280], [1914, 560], [1936, 1000], [1950, 1250], [1985, 2200], [2010, 3000], [2050, 3900]];
export const MINED: Timeline = [[1850, 0.12], [1885, 0.3], [1914, 0.7], [1936, 1], [1950, 1.25], [1985, 2], [2010, 2.6], [2050, 3]];

export function at(line: Timeline, year: number): number {
  let i = 0;
  while (i < line.length - 2 && line[i + 1][0] < year) i++;
  const [[y0, v0], [y1, v1]] = [line[i], line[i + 1]];
  return v0 * (v1 / v0) ** Math.max(0, Math.min(1, (year - y0) / (y1 - y0)));
}

/** People per km2 of the best farmland in 1936. With this, a world like the Earth holds 2.2 billion. */
const PEOPLE_PER_KM2 = 55;
const FULL_WORLD = 2.2e9;
/** Typical sizes in 1936, by TWC's city class, before the size of the nation counts. */
const CITY_SIZE = [8e3, 45e3, 260e3, 650e3, 900e3, 2.5e6, 4e6, 1e3];
const CAPITALS = new Set([4, 6]);
/** Output of the whole world in 1936, in the order of RESOURCES. */
const WORLD_OUTPUT = [3400, 4200, 1500, 1200, 1700, 1000, 1000, 1400, 500];
const TYPICAL_WEALTH = 35;

export function measureEndowment(
  stateCells: Uint16Array, states: number, quality: Float32Array, data: NationData, grid: Grid,
): Endowment {
  const farmland = new Float64Array(states);
  const deposits = new Float64Array(states * RESOURCES.length);
  const grids = RESOURCES.map((r) => (FROM_MINERAL[r] ? (data.minerals[FROM_MINERAL[r]] ?? null) : null));
  const rubber = RESOURCES.indexOf('rubber');
  for (let y = 0, i = 0; y < grid.height; y++) {
    const area = grid.areaKm2[y];
    for (let x = 0; x < grid.width; x++, i++) {
      const state = stateCells[i];
      if (state >= states) continue;
      farmland[state] += area * quality[i] ** 1.3;
      grids.forEach((g, r) => {
        if (g && g[i] <= 100 && g[i] > POOR_DEPOSIT) deposits[state * RESOURCES.length + r] += area * ((g[i] - POOR_DEPOSIT) / 55) ** 1.5;
      });
      if (data.vegetation?.[i] === 0) deposits[state * RESOURCES.length + rubber] += area * (0.1 + quality[i]);
    }
  }
  return { farmland, deposits };
}

/** Shares out a whole number of things by weight, with at most `room` for each. */
export function shareOut(total: number, weights: ArrayLike<number>, room?: ArrayLike<number>): number[] {
  const out = new Array<number>(weights.length).fill(0);
  let left = Math.round(total);
  while (left > 0) {
    const open: { i: number; exact: number }[] = [];
    let sum = 0;
    for (let i = 0; i < weights.length; i++) {
      if (weights[i] <= 0 || (room && out[i] >= room[i])) continue;
      open.push({ i, exact: weights[i] });
      sum += weights[i];
    }
    if (open.length === 0) break;
    const round = left;
    for (const o of open) {
      o.exact = (o.exact / sum) * round;
      const n = Math.min(Math.floor(o.exact), room ? room[o.i] - out[o.i] : Infinity);
      out[o.i] += n;
      left -= n;
    }
    // What is left after rounding down goes to those who lost most by it.
    open.sort((a, b) => (b.exact % 1) - (a.exact % 1) || a.i - b.i);
    for (const { i } of open) {
      if (left === 0) break;
      if (room && out[i] >= room[i]) continue;
      out[i]++;
      left--;
    }
  }
  return out;
}

/** Works out who lives where and what they make, for a game that starts in the given year. */
export function startingEconomy(world: Pick<GameWorld, 'states' | 'cities' | 'nations' | 'endowment' | 'provinces'>, year: number): Economy {
  const { states, cities, nations, endowment, provinces } = world;
  const wealth = states.map((s) => Math.max(5, s.wealth));
  const worldPeople = PEOPLE_PER_KM2 * endowment.farmland.reduce((a, b) => a + b, 0) * at(PEOPLE, year);

  const nationFarmland = new Float64Array(nations.length);
  states.forEach((s, i) => s.nation < nations.length && (nationFarmland[s.nation] += endowment.farmland[i]));
  const citySize = Float64Array.from(cities, (c) => {
    const people = PEOPLE_PER_KM2 * (nationFarmland[c.nation] ?? 0);
    const ofNation = Math.max(0.3, Math.min(2.5, (people / 16e6) ** 0.35));
    const rich = (Math.max(5, nations[c.nation]?.wealth ?? TYPICAL_WEALTH) / TYPICAL_WEALTH) ** 0.6;
    const size = CITY_SIZE[c.tier] * (0.55 + 1.5 * c.score) * rich * (CAPITALS.has(c.tier) ? ofNation : Math.sqrt(ofNation));
    // Even the smallest island nation has a real capital, and no city outgrows its nation.
    return Math.max(CAPITALS.has(c.tier) ? 6_000 : 400, Math.min(size, 0.3 * people));
  });
  const cityTotal = citySize.reduce((a, b) => a + b, 0);
  const cityScale = cityTotal > 0 ? (worldPeople * at(IN_CITIES, year)) / Math.max(cityTotal, 0.05 * worldPeople) : 0;
  const cityPopulation = citySize.map((s) => s * cityScale);
  const urban = new Float64Array(states.length);
  cities.forEach((c, i) => (urban[c.state] += cityPopulation[i]));

  const ruralWeight = endowment.farmland.map((f, i) => f + states[i].areaKm2 * 0.002);
  const ruralTotal = ruralWeight.reduce((a, b) => a + b, 0) || 1;
  const rural = Math.max(0, worldPeople - cityPopulation.reduce((a, b) => a + b, 0));
  const population = ruralWeight.map((w, i) => (rural * w) / ruralTotal + urban[i]);

  // ---- industry ------------------------------------------------------------------------------------
  const size = worldPeople / at(PEOPLE, year) / FULL_WORLD;
  const slots = new Uint8Array(states.length);
  const infrastructure = new Uint8Array(states.length);
  states.forEach((s, i) => {
    const density = population[i] / Math.max(1, s.areaKm2);
    const cityWeight = Math.max(0, ...s.cities.map((c) => cityPopulation[c]));
    slots[i] = stateCategory(population[i] / at(PEOPLE, year), cityWeight / at(PEOPLE, year), density).slots;
    infrastructure[i] = Math.max(0, Math.min(5, Math.round(0.3 + 1.35 * Math.log10(1 + density) * (wealth[i] / TYPICAL_WEALTH) + (year - 1936) / 60)));
  });
  const nationWeight = new Float64Array(nations.length);
  states.forEach((s, i) => {
    if (s.nation < nations.length) nationWeight[s.nation] += (population[i] / 1e6) ** 0.95 * (wealth[i] / TYPICAL_WEALTH) ** 2.2;
  });
  const factories = at(FACTORIES, year) * size;
  const perNation = shareOut(factories, nationWeight);
  const [civilian, military, dockyards] = [0, 1, 2].map(() => new Uint8Array(states.length));
  const coastal = states.map((s) => s.provinces.some((p) => provinces.coastal[p] === 1));
  nations.forEach((nation, n) => {
    const own = nation.states;
    const weight = own.map((s) => (urban[s] * 3 + population[s] * 0.25) * (wealth[s] / TYPICAL_WEALTH) ** 1.5);
    const room = own.map((s) => slots[s]);
    const docks = shareOut(perNation[n] * (own.some((s) => coastal[s]) ? 0.2 : 0), weight.map((w, k) => (coastal[own[k]] ? w : 0)), room.map((r) => Math.ceil(r / 3)));
    const left = room.map((r, k) => r - docks[k]);
    const rest = perNation[n] - docks.reduce((a, b) => a + b, 0);
    const mil = shareOut(rest * 0.36, weight, left.map((r) => Math.ceil(r / 2)));
    const civ = shareOut(rest - mil.reduce((a, b) => a + b, 0), weight, left.map((r, k) => r - mil[k]));
    own.forEach((s, k) => {
      civilian[s] = civ[k];
      military[s] = mil[k];
      dockyards[s] = docks[k];
    });
  });

  // ---- raw materials -------------------------------------------------------------------------------
  const kinds = RESOURCES.length;
  const resources = new Uint16Array(states.length * kinds);
  for (let r = 0; r < kinds; r++) {
    // Few people means few mines, however rich the ground is.
    const weight = states.map((s, i) => endowment.deposits[i * kinds + r] ** 0.85 * Math.min(1, 0.25 + population[i] / at(PEOPLE, year) / 2.5e6) * (s.nation < nations.length ? 1 : 0));
    const total = weight.reduce((a, b) => a + b, 0);
    if (total <= 0) continue;
    const output = WORLD_OUTPUT[r] * size * at(MINED, year);
    // Leave out deposits too small to matter and give their part to the others.
    const worthIt = weight.map((w) => ((output * w) / total >= 1.5 ? w : 0));
    shareOut(output, worthIt.some((w) => w > 0) ? worthIt : weight).forEach((n, i) => (resources[i * kinds + r] = n));
  }
  return { year, population, infrastructure, civilian, military, dockyards, slots, resources, cityPopulation, victoryPoints: victoryPoints(world, cityPopulation) };
}

/** What holding a city is worth when nations decide whether to give up. */
function victoryPoints({ cities, nations }: Pick<GameWorld, 'cities' | 'nations'>, people: Float64Array): Uint8Array<ArrayBuffer> {
  const largest = Math.max(1, ...people);
  const worth = Uint8Array.from(people, (p) => Math.round(1 + 34 * (p / largest) ** 0.6));
  nations.forEach((n) => n.capital >= 0 && (worth[n.capital] = Math.max(5, Math.round(worth[n.capital] * 1.4))));
  return worth.map((v, i) => (cities[i].tier === 7 ? 1 : v));
}

export interface StateCategory {
  name: string;
  /** Room for factories. */
  slots: number;
}

const CATEGORIES: readonly (StateCategory & { people: number; city: number })[] = [
  { name: 'World city', slots: 12, people: 0, city: 3e6 },
  { name: 'Great city', slots: 10, people: 0, city: 1.4e6 },
  { name: 'City region', slots: 8, people: 0, city: 6e5 },
  { name: 'Industrial towns', slots: 6, people: 4e6, city: 2.2e5 },
  { name: 'Market towns', slots: 4, people: 2e6, city: 6e4 },
  { name: 'Farming region', slots: 2, people: 3e5, city: 2e4 },
  { name: 'Sparse country', slots: 1, people: 3e4, city: 5e3 },
  { name: 'Wilderness', slots: 0, people: 0, city: 0 },
];

/** Sorts a state by its people and its largest city, both counted as if the year were 1936. */
export function stateCategory(people: number, largestCity: number, density: number): StateCategory {
  if (density < 0.3 && largestCity < 2e4) return CATEGORIES[CATEGORIES.length - 1];
  return CATEGORIES.find((c) => largestCity >= c.city || (c.people > 0 && people >= c.people))!;
}
