import { create } from 'zustand';
import type { WorldMap } from '../mapbuild/buildTerrain.ts';
import { type Economy, type Resource, startingEconomy } from '../mapbuild/economy.ts';
import type { GameMap } from '../render/gameMap.ts';
import type { GuideId, MapStyle } from '../render/mapRenderer.ts';
import type { ProjectionId } from '../render/mapView.ts';
import { Calendar } from '../shared/calendar.ts';
import { isScale, mapMode, type MapModeId, paintAreas } from './mapModes.ts';
import { type NationFacts, nationFacts } from './worldFacts.ts';

export type OverlayId = 'borders' | 'names' | 'cities' | 'rivers' | 'relief' | 'plateLines' | 'sunlight';
export type Place = [lon: number, lat: number];
export type SidePanel = 'nations' | 'layers';

/** Game hours that pass per real second. */
export const SPEEDS = [1, 6, 24, 240, 720] as const;
/** Until the player can choose a date, every world with nations starts here. */
export const START_YEAR = 1936;

/** What the panels need to know about the view; the map itself owns the real one. */
export interface ViewInfo {
  lon: number;
  lat: number;
  kmPerPx: number;
  groundKmPerPx: number;
  /** Goes up with every change, so overlays know when to redraw. */
  version: number;
}

/** The nation and state the player is looking at. -1 is none; land nobody owns has a state but no nation. */
export interface Selection {
  nation: number;
  state: number;
}
export const NOTHING_SELECTED: Selection = { nation: -1, state: -1 };

/** What the player likes to have open. The browser remembers it. */
interface Preferences {
  side: SidePanel | null;
  sliders: boolean;
}

interface AppState extends Preferences {
  screen: 'start' | 'loading' | 'map';
  progress: { percent: number; message: string };
  error: string | null;

  world: WorldMap | null;
  calendar: Calendar | null;
  map: GameMap | null;
  /** People and industry on the start date, and totals per nation. Null in worlds without nations. */
  economy: Economy | null;
  facts: NationFacts[] | null;

  mode: MapModeId;
  /** The raw material shown on the resources map. */
  resource: Resource;
  overlays: Record<OverlayId, { on: boolean; strength: number }>;
  guides: Record<GuideId, boolean>;
  projection: ProjectionId;
  view: ViewInfo;

  /** Days since the start of year 0; the fraction is the time of day. */
  day: number;
  playing: boolean;
  speed: number;

  tool: 'inspect' | 'ruler';
  selection: Selection;
  pin: Place | null;
  pinName: string;
  hover: Place | null;
  hoverProvince: number | null;
  ruler: Place[];

  /** What is open in the drawer over the left of the map. */
  panel: 'nation' | 'state' | 'legend' | 'data' | null;
  tab: string | null;
}

const PREFERENCES = 'worldsim.preferences';
function savedPreferences(): Preferences {
  const usual: Preferences = { side: 'nations', sliders: true };
  try {
    return { ...usual, ...JSON.parse(localStorage.getItem(PREFERENCES) ?? '{}') };
  } catch {
    return usual;
  }
}

export const useApp = create<AppState>(() => ({
  ...savedPreferences(),
  screen: 'start',
  progress: { percent: 0, message: '' },
  error: null,
  world: null,
  calendar: null,
  map: null,
  economy: null,
  facts: null,
  mode: 'natural',
  resource: 'steel',
  overlays: {
    borders: { on: true, strength: 1 },
    names: { on: true, strength: 1 },
    cities: { on: true, strength: 1 },
    rivers: { on: true, strength: 1 },
    relief: { on: true, strength: 1 },
    plateLines: { on: false, strength: 1 },
    sunlight: { on: true, strength: 0.85 },
  },
  guides: { equator: false, tropics: false, polar: false, grid: false },
  projection: 'globe',
  view: { lon: 0, lat: 0, kmPerPx: 14, groundKmPerPx: 14, version: 0 },
  day: 0,
  playing: false,
  speed: 6,
  tool: 'inspect',
  selection: NOTHING_SELECTED,
  pin: null,
  pinName: '',
  hover: null,
  hoverProvince: null,
  ruler: [],
  panel: null,
  tab: null,
}));

export const setApp = useApp.setState;
export const getApp = useApp.getState;

useApp.subscribe(({ side, sliders }, before) => {
  if (side === before.side && sliders === before.sliders) return;
  try {
    localStorage.setItem(PREFERENCES, JSON.stringify({ side, sliders }));
  } catch {
    // Without storage the layout simply starts fresh next time.
  }
});

/** The colours of each map mode are painted once and kept until the economy changes. */
const painted = new WeakMap<Economy, Map<string, Uint8Array<ArrayBuffer>>>();
function areaColors(s: Pick<AppState, 'world' | 'economy' | 'resource'>, mode: MapModeId): Uint8Array<ArrayBuffer> | null {
  const game = s.world?.game;
  if (!game || !s.economy) return null;
  const kept = painted.get(s.economy) ?? new Map<string, Uint8Array<ArrayBuffer>>();
  painted.set(s.economy, kept);
  const key = mode === 'resources' ? `${mode} ${s.resource}` : mode;
  const areas = kept.get(key) ?? paintAreas(mode, game, s.economy, s.resource);
  kept.set(key, areas);
  return areas;
}

export function mapStyle(s: AppState, modeId: MapModeId = s.mode): MapStyle {
  const strength = (id: OverlayId) => (s.overlays[id].on ? s.overlays[id].strength : 0);
  const mode = mapMode(modeId);
  const names = strength('names');
  return {
    base: mode.base,
    areas: mode.base === 'areas' ? areaColors(s, modeId) : null,
    glow: mode.glow ?? 0,
    borders: strength('borders'),
    names: { nations: mode.names === 'nations' ? names : 0, nature: mode.names === 'nature' ? names : 0, darkInk: !mode.nationColors },
    cities: strength('cities'),
    rivers: strength('rivers'),
    // Shading changes how light a colour looks, so maps that show amounts keep it faint.
    relief: strength('relief') * (isScale(modeId) ? 0.4 : 1),
    plateLines: strength('plateLines'),
    sunlight: strength('sunlight'),
    guides: s.guides,
  };
}

export function setOverlay(id: OverlayId, change: Partial<{ on: boolean; strength: number }>): void {
  setApp((s) => ({ overlays: { ...s.overlays, [id]: { ...s.overlays[id], ...change } } }));
}

export function toggleGuide(id: GuideId): void {
  setApp((s) => ({ guides: { ...s.guides, [id]: !s.guides[id] } }));
}

export function setProjection(projection: ProjectionId): void {
  setApp({ projection });
  getApp().map?.setProjection(projection);
}

export function openWorld(world: WorldMap): void {
  const { game } = world;
  const calendar = new Calendar(world.calendar, world.dayHours, world.axialTilt);
  const economy = game && startingEconomy(game, START_YEAR);
  const home = world.stats.landmasses[0]?.lon ?? 0;
  // Start in spring, in the morning over the largest land, so the first look is in daylight.
  const morning = (((0.42 - home / 360) % 1) + 1) % 1;
  setApp({
    screen: 'map',
    error: null,
    world,
    calendar,
    economy,
    facts: game && economy && nationFacts(game, economy),
    mode: game ? 'political' : 'natural',
    day: calendar.dayOf(game ? START_YEAR : world.year, world.calendar.equinoxDay) + morning,
    playing: false,
    selection: NOTHING_SELECTED,
    pin: null,
    pinName: '',
    ruler: [],
    hover: null,
    hoverProvince: null,
    panel: null,
    tab: null,
  });
}
