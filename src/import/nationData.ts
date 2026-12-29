import { vecToLonLat } from '../shared/geo.ts';
import type { NumberArray, TwcFile } from './twcReader.ts';
import type { Progress } from './worldData.ts';

/** A named natural feature, such as a sea or a mountain range. */
export interface Place {
  type: string;
  name: string;
  areaKm2: number;
  lon: number;
  lat: number;
  /** Direction of its long side in radians, from east towards north, with its length and width in radians. */
  angle: number;
  length: number;
  width: number;
}

export interface TwcNation {
  /** The number TWC uses on its maps. */
  id: number;
  name: string;
  government: string;
}

export interface TwcRegion {
  id: number;
  name: string;
  /** Province, county, state, district or march. */
  kind: string;
  nation: number;
}

export interface TwcCity {
  name: string;
  /** Index of its grid cell. */
  cell: number;
  lon: number;
  lat: number;
  /** 0 village, 1 town, 2 metropolis, 3 major, 4 capital, 5 megalopolis, 6 capital and megalopolis, 7 outpost. */
  tier: number;
  nation: number;
  score: number;
}

export const MINERALS = ['iron', 'copper', 'gold', 'tin_tungsten', 'nickel_pge', 'bauxite', 'hydrocarbons', 'coal'] as const;
export type Mineral = (typeof MINERALS)[number];

type ByteGrid = Uint8Array<ArrayBuffer>;

/** Position in `places` plus 1 of the named place at each cell of a smaller grid; 0 is none. */
export interface PlaceMap {
  width: number;
  height: number;
  map: Uint16Array<ArrayBuffer>;
}

/** Everything in a finished TWC world that nations are built from. Grids that TWC did not make are null. */
export interface NationData {
  nationMap: NumberArray;
  regionMap: NumberArray | null;
  nations: TwcNation[];
  regions: TwcRegion[];
  cities: TwcCity[];
  places: Place[];
  /** Where the named waters, mountains and deserts lie. */
  waters: PlaceMap | null;
  mountains: PlaceMap | null;
  deserts: PlaceMap | null;
  /** 0 to 100, indexed by TWC's number; -1 where it has none. */
  nationWealth: Float32Array | null;
  regionWealth: Float32Array | null;
  /** Line pieces from source to mouth: x, y and flow at both ends, all from 0 to 1. */
  rivers: Float32Array | null;
  farming: ByteGrid | null;
  comfort: ByteGrid | null;
  fertility: ByteGrid | null;
  vegetation: ByteGrid | null;
  wetland: ByteGrid | null;
  minerals: Partial<Record<Mineral, ByteGrid>>;
}

interface TwcEntity {
  type: string;
  ref: number;
  parent?: number | null;
  gen: string;
  custom?: string | null;
  area?: number;
  govForm?: string;
  anchor?: [number, number, number];
  ext?: [number, number];
  orient?: number;
}

const nameOf = (e: TwcEntity | undefined, fallback: string) => e?.custom?.trim() || e?.gen || fallback;

/** Reads nations, regions, cities and what decides their strength. Returns null when the world has none yet. */
export async function loadNations(file: TwcFile, progress: Progress = () => {}): Promise<NationData | null> {
  const borders = file.layer('political_borders');
  const labels = file.layer('labels');
  const cityLayer = file.layer('cities');
  if (!borders || !labels || !cityLayer) return null;
  progress(56, 'Reading the borders');
  const nationMap = await file.grid(borders, 'countryMap');
  if (!nationMap || !nationMap.some((id) => id > 0)) return null;
  const regionMap = await file.grid(borders, 'subregionMap');

  // After the player renames something in TWC, the new list is kept in project.json instead.
  const entities = (labels.entities ?? (await file.values(labels, ['entities'])).entities ?? []) as TwcEntity[];
  const ofType = (type: string) => new Map(entities.filter((e) => e.type === type).map((e) => [e.ref, e]));
  const countries = ofType('country');
  const regionLabels = ofType('region');
  const nations: TwcNation[] = distinct(nationMap).map((id) => {
    const e = countries.get(id);
    return { id, name: nameOf(e, `Nation ${id}`), government: e?.govForm ?? 'republic' };
  });
  const regions: TwcRegion[] = regionMap
    ? distinct(regionMap).map((id) => {
        const e = regionLabels.get(id);
        return { id, name: nameOf(e, `Region ${id}`), kind: e?.govForm ?? 'province', nation: e?.parent ?? 0 };
      })
    : [];

  const natural = entities.filter((e) => e.anchor && e.ext && e.type !== 'country' && e.type !== 'region');
  const places = natural.map((e): Place => {
    const [lon, lat] = vecToLonLat(...e.anchor!);
    return { type: e.type, name: nameOf(e, e.type), areaKm2: e.area ?? 0, lon, lat, angle: e.orient ?? 0, length: e.ext![0], width: e.ext![1] };
  });

  progress(60, 'Reading the names and cities');
  const placeOf = new Map(natural.map((e, i) => [e, i + 1]));
  const placeMap = async (name: string, ...types: string[]): Promise<PlaceMap | null> => {
    const [width, height] = [1024, 512];
    const map = await file.buffer(labels, name);
    // TWC stores the position in its own list, plus 1.
    const place = (v: number) => (v && types.includes(entities[v - 1]?.type) ? (placeOf.get(entities[v - 1]) ?? 0) : 0);
    return map?.length === width * height ? { width, height, map: Uint16Array.from(map, place) } : null;
  };

  const bytes = async (type: string, name: string) => {
    const grid = await file.grid(file.layer(type), name);
    return grid instanceof Uint8Array ? grid : null;
  };
  const floats = async (type: string, name: string) => {
    const buffer = await file.buffer(file.layer(type), name);
    return buffer instanceof Float32Array ? buffer : null;
  };

  progress(63, 'Reading soils, plants and minerals');
  const minerals: NationData['minerals'] = {};
  for (const key of MINERALS) {
    const grid = await bytes('resources', `pot_${key}`);
    if (grid) minerals[key] = grid;
  }
  return {
    nationMap,
    regionMap: regions.length > 0 ? regionMap : null,
    nations,
    regions,
    cities: await loadCities(file),
    places,
    waters: await placeMap('waterLabelMap', 'ocean', 'sea', 'lake'),
    mountains: await placeMap('mountainLabelMap', 'mountain'),
    deserts: await placeMap('desertLabelMap', 'desert'),
    nationWealth: await floats('wealth', 'countryWealth'),
    regionWealth: await floats('wealth', 'regionWealth'),
    rivers: await floats('rivers', 'vectorData'),
    farming: await bytes('wealth', 'pillar_agriculture'),
    comfort: await bytes('wealth', 'pillar_habitability'),
    fertility: await bytes('soils', 'fertility'),
    vegetation: await bytes('vegetation', 'formationMap'),
    wetland: await bytes('soils', 'wetlandType'),
    minerals,
  };
}

async function loadCities(file: TwcFile): Promise<TwcCity[]> {
  const layer = file.layer('cities');
  const [position, tier, nation, score, cell] = await Promise.all(
    ['cityPos', 'cityTier', 'cityCountry', 'cityScore', 'cityPixel'].map((name) => file.buffer(layer, name)),
  );
  if (!layer || !position || !tier || !nation || !cell) return [];
  const names = (layer.cityNames ?? (await file.values(layer, ['cityNames'])).cityNames ?? []) as string[];
  return Array.from(tier, (t, i) => {
    const [lon, lat] = vecToLonLat(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]);
    return { name: names[i] || `City ${i + 1}`, cell: cell[i], lon, lat, tier: t, nation: nation[i], score: score?.[i] ?? 0.2 };
  });
}

/** The numbers above 0 that appear on a map, in order. */
function distinct(map: NumberArray): number[] {
  const seen = new Set<number>();
  let last = 0;
  for (const id of map) {
    if (id !== last && id > 0) seen.add(id);
    last = id;
  }
  return [...seen].sort((a, b) => a - b);
}
