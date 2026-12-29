import type { NationData } from '../import/nationData.ts';
import type { TerrainData } from '../import/worldData.ts';
import { latOfRow } from '../shared/geo.ts';
import { estimateClimate, LAPSE_PER_KM, rainAt, seaLevelTemp } from './estimateClimate.ts';
import type { Grid } from './grid.ts';

const step = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** TWC's scores for farming and comfort end at about this value. */
const BEST_SCORE = 74;
const BEST_SOIL = 88;

/** How many people the land can feed, per cell: 0 for sea, ice and bare desert, 1 for the best farmland. */
export function landQuality(terrain: TerrainData, data: NationData, grid: Grid): Float32Array<ArrayBuffer> {
  const { heightKm, tempC, rainMm, averageTemp, wetness } = terrain;
  const { farming, comfort, fertility } = data;
  const { width, height, cellKm } = grid;
  const out = new Float32Array(grid.size);
  const estimate = tempC && rainMm ? null : estimateClimate(heightKm, width, height, wetness);
  for (let y = 0, i = 0; y < height; y++) {
    const base = seaLevelTemp(latOfRow(y, height), averageTemp);
    for (let x = 0; x < width; x++, i++) {
      const h = heightKm[i];
      if (h <= 0) continue;
      const t = estimate ? base - LAPSE_PER_KM * h : tempC![i];
      const rain = estimate ? rainAt(estimate, x, y) : rainMm![i];
      const climate = step(-4, 12, t) * (1 - 0.35 * step(26, 33, t)) * step(0.08, 0.6, rain / (59 * Math.max(0, Math.min(30, t)) + 60));
      const farm = farming ? farming[i] / BEST_SCORE : fertility ? (fertility[i] / BEST_SOIL) * climate : climate;
      const ease = comfort ? comfort[i] / BEST_SCORE : climate;
      const up = y + 1 < height ? Math.abs(heightKm[i + width] - h) : 0;
      const side = Math.abs(heightKm[x + 1 < width ? i + 1 : i + 1 - width] - h);
      const flat = 1 - 0.6 * step(0.015, 0.07, Math.max(up, side) / cellKm);
      out[i] = Math.min(1, farm ** 1.25 * (0.3 + 0.7 * ease)) * flat;
    }
  }
  return out;
}
