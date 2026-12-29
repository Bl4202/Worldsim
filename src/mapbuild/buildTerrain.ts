import { landStats, type LandStats } from '../import/landStats.ts';
import type { Progress, TerrainData } from '../import/worldData.ts';
import { paintGround } from './groundColor.ts';

/** A loaded world plus everything the graphics card needs to draw it. */
export interface TerrainMap extends TerrainData {
  stats: LandStats;
  heightHalf: Float16Array<ArrayBuffer>;
  /** Colour of the land from above; alpha is tree cover. */
  ground: Uint8Array<ArrayBuffer>;
  /** Plate number x 2, plus 1 on land. */
  cells: Uint16Array<ArrayBuffer>;
}

export function buildTerrain(terrain: TerrainData, progress: Progress = () => {}): TerrainMap {
  const { heightKm, plateId, width, height } = terrain;
  progress(50, 'Measuring the continents');
  const stats = landStats(heightKm, width, height, terrain.radiusKm);

  progress(65, terrain.tempC ? 'Painting the land' : 'Estimating the climate');
  const ground = paintGround(terrain);

  progress(90, 'Preparing the map');
  const cells = new Uint16Array(width * height);
  for (let i = 0; i < cells.length; i++) cells[i] = (plateId ? plateId[i] * 2 : 0) + (heightKm[i] > 0 ? 1 : 0);
  return { ...terrain, stats, heightHalf: new Float16Array(heightKm), ground, cells };
}

/** The large arrays to hand over between threads instead of copying them. */
export function transferables(map: TerrainMap): ArrayBuffer[] {
  return Object.values(map).flatMap((value) => (ArrayBuffer.isView(value) ? [value.buffer as ArrayBuffer] : []));
}
