import { create } from 'zustand';
import type { TerrainMap } from '../mapbuild/buildTerrain.ts';
import type { GameMap } from '../render/gameMap.ts';
import type { GuideId, MapModeId, MapStyle } from '../render/mapRenderer.ts';
import type { ProjectionId } from '../render/mapView.ts';
import { Calendar } from '../shared/calendar.ts';

export type OverlayId = 'relief' | 'plateLines' | 'sunlight';
export type Place = [lon: number, lat: number];

/** Game hours that pass per real second. */
export const SPEEDS = [1, 6, 24, 240, 720] as const;

/** What the panels need to know about the view; the map itself owns the real one. */
export interface ViewInfo {
  lon: number;
  lat: number;
  kmPerPx: number;
  groundKmPerPx: number;
  /** Goes up with every change, so overlays know when to redraw. */
  version: number;
}

interface AppState {
  screen: 'start' | 'loading' | 'map';
  progress: { percent: number; message: string };
  error: string | null;

  world: TerrainMap | null;
  calendar: Calendar | null;
  map: GameMap | null;

  mode: MapModeId;
  overlays: Record<OverlayId, { on: boolean; strength: number }>;
  guides: Record<GuideId, boolean>;
  projection: ProjectionId;
  view: ViewInfo;

  /** Days since the start of year 0; the fraction is the time of day. */
  day: number;
  playing: boolean;
  speed: number;

  tool: 'inspect' | 'ruler';
  pin: Place | null;
  pinName: string;
  hover: Place | null;
  ruler: Place[];

  panel: 'legend' | 'data' | null;
  tab: string | null;
}

export const useApp = create<AppState>(() => ({
  screen: 'start',
  progress: { percent: 0, message: '' },
  error: null,
  world: null,
  calendar: null,
  map: null,
  mode: 'natural',
  overlays: {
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
  pin: null,
  pinName: '',
  hover: null,
  ruler: [],
  panel: null,
  tab: null,
}));

export const setApp = useApp.setState;
export const getApp = useApp.getState;

export function mapStyle(s: AppState): MapStyle {
  const strength = (id: OverlayId) => (s.overlays[id].on ? s.overlays[id].strength : 0);
  return {
    mode: s.mode,
    relief: strength('relief'),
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

export function openWorld(world: TerrainMap): void {
  const calendar = new Calendar(world.calendar, world.dayHours, world.axialTilt);
  const home = world.stats.landmasses[0]?.lon ?? 0;
  // Start in spring, in the morning over the largest land, so the first look is in daylight.
  const morning = (((0.42 - home / 360) % 1) + 1) % 1;
  setApp({
    screen: 'map',
    error: null,
    world,
    calendar,
    day: calendar.dayOf(world.year, world.calendar.equinoxDay) + morning,
    playing: false,
    pin: null,
    pinName: '',
    ruler: [],
    hover: null,
  });
}
