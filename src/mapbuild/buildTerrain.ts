import { landStats, type LandStats } from '../import/landStats.ts';
import type { Progress, TerrainData } from '../import/worldData.ts';
import type { GameWorld } from './gameWorld.ts';
import { paintGround } from './groundColor.ts';

/** A loaded world plus everything the graphics card needs to draw it. */
export interface WorldMap extends TerrainData {
  stats: LandStats;
  heightHalf: Float16Array<ArrayBuffer>;
  /** Colour of the land from above; alpha is tree cover. */
  ground: Uint8Array<ArrayBuffer>;
  /** Nations, states and provinces. Null while the world has none. */
  game: GameWorld | null;
}

export function buildTerrain(terrain: TerrainData, progress: Progress = () => {}): Omit<WorldMap, 'game'> {
  const { heightKm, width, height } = terrain;
  progress(46, 'Measuring the continents');
  const stats = landStats(heightKm, width, height, terrain.radiusKm);
  progress(50, terrain.tempC ? 'Painting the land' : 'Estimating the climate');
  const ground = paintGround(terrain);
  return { ...terrain, stats, heightHalf: new Float16Array(heightKm), ground };
}

/** The large arrays inside a value, to hand over between threads instead of copying them. */
export function transferables(value: unknown, found = new Set<ArrayBuffer>()): ArrayBuffer[] {
  if (ArrayBuffer.isView(value)) found.add(value.buffer as ArrayBuffer);
  else if (Array.isArray(value)) {
    if (typeof value[0] === 'object') for (const item of value) transferables(item, found);
  } else if (value && typeof value === 'object') for (const item of Object.values(value)) transferables(item, found);
  return [...found];
}
