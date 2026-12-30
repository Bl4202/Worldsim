import type { Place as NamedPlace } from '../import/nationData.ts';
import { getApp, NOTHING_SELECTED, type Place, setApp } from './store.ts';

/** Width of the drawer that covers the left of the map, in screen pixels. The same as --drawer in theme.css. */
const DRAWER_PX = 330;

/** Turns the map to a place and puts it in the middle of the part that the drawer leaves free. */
export function flyTo(lon: number, lat: number, kmPerPx?: number): void {
  const { map, panel } = getApp();
  map?.flyTo(lon, lat, kmPerPx, panel ? DRAWER_PX : 0);
}

/** Flies so that something this long, in radians, fills about half of the view. */
function flyToSize(lon: number, lat: number, length: number): void {
  const { map, world } = getApp();
  if (!map || !world) return;
  const km = (length * world.radiusKm) / (0.42 * Math.min(map.view.width, map.view.height * 1.6));
  flyTo(lon, lat, Math.max(1, Math.min(map.view.wholeWorldKmPerPx * 0.85, km)));
}

export function showNation(nation: number, fly = true): void {
  const info = getApp().game?.nations[nation];
  if (!info) return;
  setApp({ selection: { nation, state: -1 }, panel: 'nation', war: null });
  // Its name already lies along the main part of the nation, so it tells where that is and how long.
  if (fly) flyToSize(info.label.lon, info.label.lat, Math.max(info.label.length * 1.2, 0.05));
}

export function showState(state: number, fly = true): void {
  const info = getApp().game?.states[state];
  if (!info) return;
  setApp({ selection: { nation: ownerOf(state), state }, panel: 'state', war: null });
  if (fly) flyToSize(info.label.lon, info.label.lat, Math.sqrt(info.areaKm2) / getApp().world!.radiusKm);
}

export function showCity(city: number): void {
  const info = getApp().game?.cities[city];
  if (!info) return;
  showState(info.state, false);
  flyTo(info.lon, info.lat, 1.6);
}

export const showWarDetail = (war: number): void => void setApp({ war, tab: null });
export const showAlliance = (alliance: number): void => void setApp({ alliance, panel: 'alliance', war: null });

export function showPlace({ lon, lat, length }: NamedPlace): void {
  flyToSize(lon, lat, length);
}

/** Position of the nation that owns a state, or -1. */
export function ownerOf(state: number): number {
  const game = getApp().game;
  const nation = game?.states[state]?.nation ?? -1;
  return game && nation < game.nations.length ? nation : -1;
}

/** The state of a land province, or -1 for water, the sky and worlds without nations. */
export function stateAt(province: number | null): number {
  const provinces = getApp().game?.provinces;
  return provinces && province !== null && province < provinces.land ? provinces.state[province] : -1;
}

/** Left click looks at a state, right click at its nation. The data panel and the ruler use clicks for themselves. */
export function clickMap(place: Place, province: number | null, button: 'left' | 'right'): void {
  const { tool, ruler, game, panel } = getApp();
  if (tool === 'ruler') {
    if (button === 'left') setApp({ ruler: ruler.length === 1 ? [ruler[0], place] : [place] });
    return;
  }
  const state = stateAt(province);
  const nation = ownerOf(state);
  if (!game) {
    setApp({ pin: place, panel: 'data' });
  } else if (button === 'left' && panel === 'data') {
    setApp({ pin: place, selection: { nation, state } });
  } else if (state < 0) {
    clearSelection();
  } else {
    setApp({ selection: { nation, state }, panel: button === 'right' && nation >= 0 ? 'nation' : 'state' });
  }
}

export function clearSelection(): void {
  setApp((s) => ({ selection: NOTHING_SELECTED, panel: s.panel === 'nation' || s.panel === 'state' ? null : s.panel }));
}

/** Opens the peace conference of a war, to watch the winners take turns. */
export const showPeace = (war: number): void => void setApp({ peace: { war, resume: false }, war: null });
