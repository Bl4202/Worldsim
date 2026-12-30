import { FAMILIES, familyOf } from '../content/governments.ts';
import { IDEOLOGY_INFO } from '../content/ideologies.ts';
import { type Economy, RESOURCES, type Resource } from '../mapbuild/economy.ts';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import { provinceCount, type Terrain, TERRAINS } from '../mapbuild/provinces.ts';
import type { MapStyle } from '../render/mapRenderer.ts';
import { hexToRgb } from '../render/palette.ts';
import type { Report } from '../sim/report.ts';
import type { Live } from './store.ts';

export interface MapMode {
  id: string;
  name: string;
  /** What it shows, in a word or two. */
  tag: string;
  base: MapStyle['base'];
  /** Whose names are on the map: those of nations and states, or those of mountains, deserts and forests. */
  names: 'nations' | 'nature';
  /** Strength of the coloured band along national borders. */
  glow?: number;
  needsNations?: boolean;
}

const MODES = [
  { id: 'political', name: 'Political', tag: 'Nations', base: 'areas', names: 'nations', glow: 1, needsNations: true },
  { id: 'states', name: 'States', tag: 'Nations', base: 'areas', names: 'nations', needsNations: true },
  { id: 'ideology', name: 'Camps', tag: 'Politics', base: 'areas', names: 'nations', glow: 0.5, needsNations: true },
  { id: 'alliances', name: 'Alliances', tag: 'Politics', base: 'areas', names: 'nations', glow: 0.5, needsNations: true },
  { id: 'relations', name: 'Relations', tag: 'Politics', base: 'areas', names: 'nations', needsNations: true },
  { id: 'government', name: 'Government', tag: 'Politics', base: 'areas', names: 'nations', glow: 0.5, needsNations: true },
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
export function classOf({ limits }: Pick<Scale, 'limits'>, value: number): number {
  let i = limits.length - 1;
  while (i >= 0 && value < limits[i]) i--;
  return i;
}

/** Colours of the alliances, in the order in which they are given out. Any two of the six stay apart for colour-blind players. */
export const ALLIANCE_COLORS = ['#046fc7', '#e58212', '#ad3f7f', '#4ccea4', '#d694fd', '#516012'] as const;
/** An alliance keeps its colour for life. When all are taken, small latecomers share a grey. */
export const LATE_ALLIANCE = '#6d6a63';
export const allianceColor = (color: number): string => ALLIANCE_COLORS[color] ?? LATE_ALLIANCE;
export const INDEPENDENT = '#d3cebf';

/** What the chosen nation thinks of the others, from hatred to friendship. */
export const RELATIONS: Pick<Scale, 'limits' | 'colors'> & { names: readonly string[] } = {
  limits: [-Infinity, -70, -35, -10, 10, 35, 70],
  colors: ['#a32c2c', '#cf6a58', '#e3ada0', '#cbc8c1', '#a9c4df', '#5c93cd', '#1f5fa8'],
  names: ['Hatred', 'Hostile', 'Cool', 'Neutral', 'Friendly', 'Close', 'Best friends'],
};
export const relationClass = (opinion: number): number => classOf(RELATIONS, opinion);
export const relationName = (opinion: number): string => RELATIONS.names[relationClass(opinion)];
export const CHOSEN_NATION = '#f0b44c';

const UNCLAIMED = [150, 146, 138, 110];
const BLANK = [214, 209, 196, 150];

/** What the colours of a map can be made from. */
export interface PaintSource {
  game: GameWorld | null;
  economy: Economy | null;
  resource: Resource;
  live: Live | null;
  opinions: Report['opinions'];
  controller: Uint16Array | null;
}
export interface Painted {
  /** Red, green, blue and strength of every province. */
  areas: Uint8Array<ArrayBuffer>;
  /** The same for the thin stripes on land that a foreign army holds: the colour of its owner. */
  stripes: Uint8Array<ArrayBuffer>;
}

/** Maps that show who rules. There, occupied land takes the holder's colour and is striped in the owner's. */
const isPolitical = (mode: MapModeId): boolean => !isScale(mode) && mode !== 'terrain';

/** The parts of the source that a map mode uses. While they stay the same, so does the picture. */
export function paintedFrom(mode: MapModeId, { game, economy, resource, live, opinions, controller }: PaintSource): unknown[] {
  return [
    mode, game, isPolitical(mode) && controller, isScale(mode) && economy, mode === 'resources' && resource,
    (mode === 'ideology' || mode === 'alliances') && live, mode === 'relations' && opinions,
  ];
}

/** The colour of a nation in a map mode that shows who rules. */
function nationPaint(mode: MapModeId, { game, live, opinions }: PaintSource): (nation: number) => readonly number[] {
  const nations = game!.nations;
  if (mode === 'government') return (n) => hexToRgb(FAMILIES[familyOf(nations[n].government)].color);
  if (mode === 'ideology') return (n) => (live ? hexToRgb(IDEOLOGY_INFO[live.nations[n].ideology].color) : BLANK);
  if (mode === 'alliances') {
    const colors = new Map(live?.factions.flatMap((f) => f.members.map((m) => [m, hexToRgb(allianceColor(f.color))] as const)));
    return (n) => colors.get(n) ?? hexToRgb(INDEPENDENT);
  }
  if (mode === 'relations') {
    const colors = new Map(opinions?.list.map((o) => [o.nation, hexToRgb(RELATIONS.colors[relationClass(o.ours)])] as const));
    return (n) => (n === opinions?.of ? hexToRgb(CHOSEN_NATION) : colors.get(n) ?? BLANK);
  }
  return (n) => nations[n].color;
}

export function paintAreas(mode: MapModeId, source: PaintSource): Painted {
  const { resource, controller } = source;
  const [game, economy] = [source.game!, source.economy!];
  const { provinces, states, nations } = game;
  const out = new Uint8Array(provinceCount(provinces) * 4);
  const stripes = new Uint8Array(out.length);
  const paint = (province: number, rgb: readonly number[], strength = 255) => out.set([rgb[0], rgb[1], rgb[2], strength], province * 4);

  if (mode === 'terrain') {
    const colors = TERRAINS.map((t) => hexToRgb(TERRAIN_COLORS[t]));
    for (let p = 0; p < provinces.land; p++) paint(p, colors[provinces.terrain[p]]);
    return { areas: out, stripes };
  }
  const shades = mode === 'states' ? stateShades(game) : null;
  const colorOf = nationPaint(mode, source);
  states.forEach((state, s) => {
    const nation = nations[state.nation];
    let color: readonly number[];
    if (isScale(mode)) {
      const scale = SCALES[mode];
      const c = classOf(scale, stateValue(mode, s, game, economy, resource));
      color = c < 0 ? BLANK : hexToRgb(scale.colors[c]);
    } else if (!nation) color = UNCLAIMED;
    else if (shades) color = nation.color.map((v) => (shades[s] < 1 ? v * shades[s] : v + (255 - v) * (shades[s] - 1)));
    else color = colorOf(state.nation);
    for (const p of state.provinces) {
      const holder = controller?.[p] ?? state.nation;
      if (holder !== state.nation && isPolitical(mode) && nations[holder]) {
        // Which of the two colours leads tells which way the land changed hands.
        const theirs = colorOf(holder);
        paint(p, theirs, theirs[3]);
        stripes.set([...color.slice(0, 3), 255], p * 4);
      } else paint(p, color, color[3]);
    }
  });
  return { areas: out, stripes };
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
