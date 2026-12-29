import { FAMILIES, familyOf } from '../content/governments.ts';
import { type Economy, RESOURCES, type Resource } from '../mapbuild/economy.ts';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import { provinceCount, type Terrain, TERRAINS } from '../mapbuild/provinces.ts';
import type { MapStyle } from '../render/mapRenderer.ts';
import { hexToRgb } from '../render/palette.ts';

export interface MapMode {
  id: string;
  name: string;
  /** What it shows, in a word or two. */
  tag: string;
  base: MapStyle['base'];
  /** Whose names are on the map: those of nations and states, or those of mountains, deserts and forests. */
  names: 'nations' | 'nature';
  /** The land is painted in the colours of its nations. */
  nationColors?: boolean;
  /** Strength of the coloured band along national borders. */
  glow?: number;
  needsNations?: boolean;
}

const MODES = [
  { id: 'political', name: 'Political', tag: 'Nations', base: 'areas', names: 'nations', nationColors: true, glow: 1, needsNations: true },
  { id: 'states', name: 'States', tag: 'Nations', base: 'areas', names: 'nations', nationColors: true, needsNations: true },
  { id: 'government', name: 'Government', tag: 'Nations', base: 'areas', names: 'nations', glow: 0.5, needsNations: true },
  { id: 'population', name: 'Population', tag: 'People', base: 'areas', names: 'nations', needsNations: true },
  { id: 'wealth', name: 'Wealth', tag: 'Economy', base: 'areas', names: 'nations', needsNations: true },
  { id: 'industry', name: 'Industry', tag: 'Economy', base: 'areas', names: 'nations', needsNations: true },
  { id: 'resources', name: 'Resources', tag: 'Economy', base: 'areas', names: 'nations', needsNations: true },
  { id: 'terrain', name: 'Terrain', tag: 'Land', base: 'areas', names: 'nature', needsNations: true },
  { id: 'natural', name: 'Natural', tag: 'From orbit', base: 'natural', names: 'nature' },
  { id: 'elevation', name: 'Elevation', tag: 'Atlas', base: 'elevation', names: 'nature' },
  { id: 'plates', name: 'Plates', tag: 'Geology', base: 'plates', names: 'nature' },
] as const satisfies readonly MapMode[];
export type MapModeId = (typeof MODES)[number]['id'];
export const MAP_MODES: readonly (MapMode & { id: MapModeId })[] = MODES;

export const mapMode = (id: MapModeId): MapMode => MAP_MODES.find((m) => m.id === id)!;

/** Colours of the ground, close to what they look like. Order as in TERRAINS. */
export const TERRAIN_COLORS: Record<Terrain, string> = {
  plains: '#bdc06a', forest: '#358248', jungle: '#114e2d', marsh: '#61b380', hills: '#bc8e3c', mountains: '#715648',
  desert: '#fbda9a', tundra: '#cabfd2', ice: '#f5fafe', urban: '#cd5c61', sea: '#3f7494', lake: '#5791a7',
};

/** Classes of a map that shows amounts, each from its limit up to the next one. */
export interface Scale {
  title: string;
  unit: string;
  limits: readonly number[];
  colors: readonly string[];
  /** What it means when a state has less than the first limit. Those states stay blank. */
  none: string;
}

/** One hue per map, from light (little) to dark (much). */
const ORANGE = ['#fee1d4', '#feb99a', '#f69162', '#dd723d', '#bd5822', '#994415', '#713416'];
const GREEN = ['#cbf4d2', '#9eddaa', '#75c487', '#51aa68', '#378e50', '#27713d', '#21542f'];
const VIOLET = ['#d4beff', '#bb9eef', '#a180d7', '#8666b9', '#6a5095', '#4f3d6e'];
const OCHRE = ['#eac682', '#d5a74f', '#bb8b1d', '#9c7102', '#7c5a07', '#5e4300'];

export type ScaleId = 'population' | 'wealth' | 'industry' | 'resources';
export const SCALES: Record<ScaleId, Scale> = {
  population: { title: 'People per km²', unit: 'people per km²', limits: [0, 1, 5, 15, 40, 100, 250], colors: ORANGE, none: 'Nobody' },
  wealth: { title: 'Wealth, from 0 to 100', unit: 'wealth', limits: [0, 15, 25, 35, 45, 55, 65], colors: GREEN, none: 'Unknown' },
  industry: { title: 'Factories and dockyards per state', unit: 'factories', limits: [1, 2, 4, 6, 9, 13], colors: VIOLET, none: 'None' },
  resources: { title: 'Mined per state', unit: 'units', limits: [1, 5, 10, 20, 40, 80], colors: OCHRE, none: 'None' },
};
export const isScale = (mode: MapModeId): mode is ScaleId => mode in SCALES;

/** The number a map of amounts shows for a state. */
export function stateValue(mode: ScaleId, state: number, game: GameWorld, economy: Economy, resource: Resource): number {
  if (mode === 'population') return economy.population[state] / Math.max(1, game.states[state].areaKm2);
  if (mode === 'wealth') return game.states[state].wealth;
  if (mode === 'industry') return economy.civilian[state] + economy.military[state] + economy.dockyards[state];
  return economy.resources[state * RESOURCES.length + RESOURCES.indexOf(resource)];
}

/** Position of the class a value belongs to, or -1 when it is below the first one. */
export function classOf({ limits }: Scale, value: number): number {
  let i = limits.length - 1;
  while (i >= 0 && value < limits[i]) i--;
  return i;
}

const UNCLAIMED = [150, 146, 138, 110];
const BLANK = [214, 209, 196, 150];

/** Red, green, blue and strength of every province in a map mode that colours areas. */
export function paintAreas(mode: MapModeId, game: GameWorld, economy: Economy, resource: Resource): Uint8Array<ArrayBuffer> {
  const { provinces, states, nations } = game;
  const out = new Uint8Array(provinceCount(provinces) * 4);
  const paint = (province: number, rgb: readonly number[], strength = 255) => out.set([rgb[0], rgb[1], rgb[2], strength], province * 4);

  if (mode === 'terrain') {
    const colors = TERRAINS.map((t) => hexToRgb(TERRAIN_COLORS[t]));
    for (let p = 0; p < provinces.land; p++) paint(p, colors[provinces.terrain[p]]);
    return out;
  }
  const shades = mode === 'states' ? stateShades(game) : null;
  states.forEach((state, s) => {
    const nation = nations[state.nation];
    let color: readonly number[];
    if (isScale(mode)) {
      const scale = SCALES[mode];
      const c = classOf(scale, stateValue(mode, s, game, economy, resource));
      color = c < 0 ? BLANK : hexToRgb(scale.colors[c]);
    } else if (!nation) color = UNCLAIMED;
    else if (mode === 'government') color = hexToRgb(FAMILIES[familyOf(nation.government)].color);
    else if (shades) color = nation.color.map((v) => (shades[s] < 1 ? v * shades[s] : v + (255 - v) * (shades[s] - 1)));
    else color = nation.color;
    for (const p of state.provinces) paint(p, color, color[3]);
  });
  return out;
}

const SHADES = [0.9, 1.22, 0.76, 1.42, 1.04];

/** Lighter and darker tints, so that neighbouring states of one nation can be told apart. */
function stateShades({ provinces: { links, land, state }, states }: GameWorld): number[] {
  const near = states.map(() => new Set<number>());
  for (let p = 0; p < land; p++) {
    for (let n = links.first[p]; n < links.first[p + 1]; n++) {
      const other = links.neighbor[n];
      if (other < land && state[other] !== state[p]) near[state[p]].add(state[other]);
    }
  }
  const chosen = new Array<number>(states.length).fill(-1);
  states.forEach((_, s) => {
    const taken = SHADES.map((_, k) => [...near[s]].filter((o) => chosen[o] === k && states[o].nation === states[s].nation).length);
    chosen[s] = taken.indexOf(Math.min(...taken));
  });
  return chosen.map((k) => SHADES[k]);
}
