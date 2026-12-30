import { create } from 'zustand';
import type { WorldMap } from '../mapbuild/buildTerrain.ts';
import { type Economy, type Resource, startingEconomy } from '../mapbuild/economy.ts';
import type { GameMap } from '../render/gameMap.ts';
import type { GuideId, MapStyle } from '../render/mapRenderer.ts';
import type { ProjectionId } from '../render/mapView.ts';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import type { Frame, Report } from '../sim/report.ts';
import type { HistoryEntry, PastWar, WatchPeace } from '../sim/world.ts';
import { Calendar } from '../shared/calendar.ts';
import { isScale, mapMode, type MapModeId, paintAreas, type Painted, paintedFrom, type PaintSource } from './mapModes.ts';
import { order, startSimulation, stopSimulation } from './simulation.ts';
import { type NationFacts, nationFacts } from './worldFacts.ts';

export type OverlayId = 'borders' | 'names' | 'cities' | 'armies' | 'rivers' | 'relief' | 'plateLines' | 'sunlight';
export type Place = [lon: number, lat: number];
export type SidePanel = 'nations' | 'wars' | 'history' | 'layers';

/** Game hours that pass per real second. */
export const SPEEDS = [1, 6, 24, 240, 720, 2400] as const;
/** From this speed on, night would cross the map so often that it flashes. */
const FLASHING_SPEED = 24;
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
/** The sun stands where the clock says. */
export const CLOCK_LIGHT = { dayOfYear: null, hour: null };

/** What the player likes to have open. The browser remembers it. */
interface Preferences {
  side: SidePanel | null;
  sliders: boolean;
  /** Which peace conferences stop the game. */
  watchPeace: WatchPeace;
}

/** The part of the simulation's reports that replaces the one before. */
export type Live = Omit<Report, 'log' | 'labels' | 'opinions' | 'ended'>;

interface AppState extends Preferences {
  screen: 'start' | 'loading' | 'map';
  progress: { percent: number; message: string };
  error: string | null;

  world: WorldMap | null;
  calendar: Calendar | null;
  map: GameMap | null;
  /** The nations and their land as they are now. Null in worlds without nations, like everything up to `opinions`. */
  game: GameWorld | null;
  /** People and industry now, and totals per nation. */
  economy: Economy | null;
  facts: NationFacts[] | null;
  /** Politics, armies and wars. Null until the simulation has started. */
  live: Live | null;
  /** Where every division is, and whose army holds every province. */
  frame: Frame | null;
  controller: Uint16Array | null;
  history: HistoryEntry[];
  /** Every war that is over, the oldest first. */
  pastWars: PastWar[];
  /** The war whose peace conference is open, and whether time ran before it stopped the game. */
  peace: { war: number; resume: boolean } | null;
  opinions: Report['opinions'];
  simulationError: string | null;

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
  /** Show day and night even at speeds where it flashes. Not remembered. */
  fastDaylight: boolean;
  /** Another day of the year or hour to see the sunlight of, while time stands still. */
  light: { dayOfYear: number | null; hour: number | null };

  tool: 'inspect' | 'ruler';
  selection: Selection;
  pin: Place | null;
  pinName: string;
  hover: Place | null;
  hoverProvince: number | null;
  ruler: Place[];

  /** What is open in the drawer over the left of the map. */
  panel: 'nation' | 'state' | 'legend' | 'data' | 'alliance' | null;
  /** The alliance that the drawer is about, and the war whose window is open over the map. */
  alliance: number | null;
  war: number | null;
  tab: string | null;
}

const PREFERENCES = 'worldsim.preferences';
function savedPreferences(): Preferences {
  const usual: Preferences = { side: 'nations', sliders: true, watchPeace: 'big' };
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
  game: null,
  economy: null,
  facts: null,
  live: null,
  frame: null,
  controller: null,
  history: [],
  pastWars: [],
  peace: null,
  opinions: null,
  simulationError: null,
  mode: 'natural',
  resource: 'steel',
  overlays: {
    borders: { on: true, strength: 1 },
    names: { on: true, strength: 1 },
    cities: { on: true, strength: 1 },
    armies: { on: true, strength: 1 },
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
  speed: 24,
  fastDaylight: false,
  light: CLOCK_LIGHT,
  tool: 'inspect',
  selection: NOTHING_SELECTED,
  pin: null,
  pinName: '',
  hover: null,
  hoverProvince: null,
  ruler: [],
  panel: null,
  alliance: null,
  war: null,
  tab: null,
}));

export const setApp = useApp.setState;
export const getApp = useApp.getState;

useApp.subscribe(({ side, sliders, watchPeace }, before) => {
  if (watchPeace !== before.watchPeace) order({ type: 'watchPeace', watch: watchPeace });
  if (side === before.side && sliders === before.sliders && watchPeace === before.watchPeace) return;
  try {
    localStorage.setItem(PREFERENCES, JSON.stringify({ side, sliders, watchPeace }));
  } catch {
    // Without storage the layout simply starts fresh next time.
  }
});

/** The colours of the map shown last, and what they were painted from. */
let painted: { from: unknown[]; colors: Painted } | null = null;
function areaColors(s: PaintSource, mode: MapModeId): Painted | null {
  if (!s.game || !s.economy) return null;
  const from = paintedFrom(mode, s);
  if (!painted || from.some((k, i) => k !== painted!.from[i])) painted = { from, colors: paintAreas(mode, s) };
  return painted.colors;
}

/** True when the map would be painted in other colours than before. */
export const repaints = (s: AppState, before: AppState): boolean =>
  mapMode(s.mode).base === 'areas' && !!s.game && paintedFrom(s.mode, s).some((k, i) => k !== paintedFrom(s.mode, before)[i]);

/** True when day and night are left out so the map does not flash. A sun moved by hand stands still, so it shows. */
export const nightHeld = (s: Pick<AppState, 'speed' | 'light' | 'fastDaylight'>): boolean => !s.fastDaylight && s.speed >= FLASHING_SPEED && s.light === CLOCK_LIGHT;

export function mapStyle(s: AppState, modeId: MapModeId = s.mode): MapStyle {
  const strength = (id: OverlayId) => (s.overlays[id].on ? s.overlays[id].strength : 0);
  const mode = mapMode(modeId);
  const names = strength('names');
  const colors = mode.base === 'areas' ? areaColors(s, modeId) : null;
  return {
    base: mode.base,
    areas: colors?.areas ?? null,
    stripes: colors?.stripes ?? null,
    glow: mode.glow ?? 0,
    borders: strength('borders'),
    names: { nations: mode.names === 'nations' ? names : 0, nature: mode.names === 'nature' ? names : 0 },
    cities: strength('cities'),
    // The maps of nature are for looking at the land.
    armies: mode.names === 'nations' ? strength('armies') : 0,
    rivers: strength('rivers'),
    // Shading changes how light a colour looks, so maps that show amounts keep it faint.
    relief: strength('relief') * (isScale(modeId) ? 0.4 : 1),
    plateLines: strength('plateLines'),
    sunlight: nightHeld(s) ? 0 : strength('sunlight'),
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

/** The day whose sunlight the map shows. */
export function lightDay({ day, light, calendar }: Pick<AppState, 'day' | 'light' | 'calendar'>): number {
  if (!calendar || (light.dayOfYear === null && light.hour === null)) return day;
  const { year, dayOfYear, hour } = calendar.date(day);
  return calendar.dayOf(year, light.dayOfYear ?? dayOfYear, light.hour ?? hour);
}

export function setPlaying(playing: boolean): void {
  setApp((s) => ({ playing: playing && !s.simulationError, light: playing ? CLOCK_LIGHT : s.light }));
}

export function openWorld(world: WorldMap): void {
  const { game } = world;
  const calendar = new Calendar(world.calendar, world.dayHours, world.axialTilt);
  const economy = game && startingEconomy(game, START_YEAR);
  const home = world.stats.landmasses[0]?.lon ?? 0;
  // Start in the morning over the largest land, so the first look is in daylight.
  const morning = (((0.42 - home / 360) % 1) + 1) % 1;
  const hours = Math.max(1, Math.round(world.dayHours));
  const hour = Math.floor(morning * hours);
  setApp({
    screen: 'map',
    error: null,
    world,
    calendar,
    game,
    economy,
    facts: game && economy && nationFacts(game, economy),
    live: null,
    frame: null,
    controller: null,
    history: [],
    pastWars: [],
    peace: null,
    opinions: null,
    simulationError: null,
    mode: game ? 'political' : 'natural',
    // Games begin on the first day of the year. Worlds without nations are shown in spring.
    day: game ? calendar.dayOf(START_YEAR) + hour / hours : calendar.dayOf(world.year, world.calendar.equinoxDay) + morning,
    playing: false,
    light: CLOCK_LIGHT,
    selection: NOTHING_SELECTED,
    pin: null,
    pinName: '',
    ruler: [],
    hover: null,
    hoverProvince: null,
    panel: null,
    alliance: null,
    war: null,
    tab: null,
  });
  if (game && economy) {
    startSimulation(game, economy, { year: START_YEAR, yearLength: calendar.yearLength, dayHours: world.dayHours, hour, radiusKm: world.radiusKm, seed: newSeed() });
  } else stopSimulation();
}

/** Every game takes its own course. Add ?seed=something to the address to see the same history again. */
function newSeed(): string {
  const wanted = new URLSearchParams(location.search).get('seed');
  return wanted ?? crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
}
