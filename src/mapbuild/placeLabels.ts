import type { NationData, Place } from '../import/nationData.ts';
import { Grid } from './grid.ts';
import { type FitOptions, fitName, type NameShape, nameWidth } from './nameFit.ts';

/** A natural feature and where its name goes on the map. */
export interface NamedPlace extends Place {
  label: NameShape;
}

const OCEAN: FitOptions = { min: 0.002, max: 0.05, stretch: 2.4 };
const LAKE: FitOptions = { min: 0.0014, max: 0.012, stretch: 1.5 };
const LAND: FitOptions = { min: 0.002, max: 0.02, stretch: 2 };
const TOO_FEW_CELLS = 6;

/** Writes every name inside the water, mountains or desert it belongs to. */
export function labelPlaces({ places, waters, mountains, deserts }: NationData, radiusKm: number): NamedPlace[] {
  const label = new Map<number, NameShape>();
  for (const area of [waters, mountains, deserts]) {
    if (!area) continue;
    const cells = new Map<number, number[]>();
    area.map.forEach((id, cell) => id > 0 && (cells.get(id - 1) ?? cells.set(id - 1, []).get(id - 1)!).push(cell));
    const grid = new Grid(area.width, area.height, radiusKm);
    for (const [i, list] of cells) {
      const room = area !== waters ? LAND : places[i].type === 'lake' ? LAKE : OCEAN;
      if (list.length >= TOO_FEW_CELLS) label.set(i, fitName(list, nameWidth(places[i].name, false), grid, room));
    }
  }
  return places.map((p, i) => ({ ...p, label: label.get(i) ?? alongLongSide(p) }));
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Without a map of the place, its name follows the long side as TWC measured it. */
function alongLongSide(p: Place): NameShape {
  const width = nameWidth(p.name, false);
  const size = clamp(Math.min((p.length * 0.72) / width, p.width * 0.3), LAND.min, LAND.max);
  // Names in areas that are about as wide as long read better level.
  const angle = p.length > p.width * 1.5 ? clamp(p.angle, -1.1, 1.1) : 0;
  return { lon: p.lon, lat: p.lat, angle, bend: 0, size, length: clamp(p.length * 0.7, size * width, size * width * LAND.stretch) };
}
