import type { NationData } from '../import/nationData.ts';
import type { TerrainData } from '../import/worldData.ts';
import { hash3 } from '../shared/noise.ts';
import type { Grid } from './grid.ts';
import { TERRAINS, type Terrain } from './provinces.ts';

const MOUNTAIN_RELIEF_KM = 0.9;
const HILL_RELIEF_KM = 0.42;
/** TWC's plant classes and climates that decide the kind of ground. */
const RAINFOREST = 0;
const DESERTS = new Set([10, 11]);
const TUNDRAS = new Set([12, 13]);
const ICE = 14;
const DRY_CLIMATES = new Set([4, 5]);
const TUNDRA_CLIMATE = 29;
const ICE_CLIMATE = 30;

const step = (a: number, b: number, x: number) => Math.max(0, Math.min(1, (x - a) / (b - a)));

/** Decides the kind of ground of every land province from relief, plants, soils and how much of it is farmed. */
export function provinceTerrain(
  cells: Uint16Array, land: number, urban: Set<number>, quality: Float32Array, terrain: TerrainData, data: NationData, grid: Grid,
): Uint8Array<ArrayBuffer> {
  const { heightKm, trees, climate } = terrain;
  const { vegetation, wetland } = data;
  const { width, height, areaKm2, rowKm, cellKm } = grid;
  const share = {
    area: new Float64Array(land), mountain: new Float64Array(land), hill: new Float64Array(land), wood: new Float64Array(land),
    jungle: new Float64Array(land), marsh: new Float64Array(land), desert: new Float64Array(land), tundra: new Float64Array(land),
    ice: new Float64Array(land), quality: new Float64Array(land),
  };
  for (let y = 0, i = 0; y < height; y++) {
    const area = areaKm2[y];
    const reach = Math.max(2, Math.min(10, Math.round((2 * cellKm) / rowKm[y])));
    for (let x = 0; x < width; x++, i++) {
      const p = cells[i];
      if (p >= land) continue;
      let low = Infinity;
      let high = 0;
      for (let ny = Math.max(0, y - 2); ny <= Math.min(height - 1, y + 2); ny++) {
        for (let dx = -reach; dx <= reach; dx += reach > 4 ? 2 : 1) {
          const h = heightKm[ny * width + ((x + dx + width) % width)];
          if (h <= 0) continue;
          if (h < low) low = h;
          if (h > high) high = h;
        }
      }
      share.area[p] += area;
      share.quality[p] += area * quality[i];
      if (high - low > MOUNTAIN_RELIEF_KM) share.mountain[p] += area;
      else if (high - low > HILL_RELIEF_KM) share.hill[p] += area;
      const plants = vegetation ? vegetation[i] : -1;
      const zone = climate ? climate[i] : -1;
      const cover = trees && trees[i] <= 100 ? trees[i] / 100 : zone >= 0 && !DRY_CLIMATES.has(zone) && zone < TUNDRA_CLIMATE ? 0.5 : 0;
      share.wood[p] += area * cover;
      if (vegetation ? plants === RAINFOREST : zone === 0) share.jungle[p] += area;
      if (wetland && wetland[i] > 0 && wetland[i] < 255) share.marsh[p] += area;
      if (vegetation ? DESERTS.has(plants) : DRY_CLIMATES.has(zone)) share.desert[p] += area;
      if (vegetation ? TUNDRAS.has(plants) : zone === TUNDRA_CLIMATE) share.tundra[p] += area;
      if (vegetation ? plants === ICE : zone === ICE_CLIMATE) share.ice[p] += area;
    }
  }

  const out = new Uint8Array(land);
  for (let p = 0; p < land; p++) {
    const of = (key: keyof typeof share) => share[key][p] / share.area[p];
    // People clear forests and drain marshes where the soil is good. Neighbours differ a little, so the map is not uniform.
    const chance = (hash3(p, 3, 7, 11) / 4294967296 - 0.5) * 0.34;
    const farmed = step(0.28, 0.85, of('quality'));
    const wood = of('wood') * (1 - 0.72 * farmed) + chance;
    let kind: Terrain = 'plains';
    if (of('ice') > 0.5) kind = 'ice';
    else if (of('mountain') > 0.5) kind = 'mountains';
    else if (urban.has(p)) kind = 'urban';
    else if (of('mountain') + of('hill') > 0.55) kind = 'hills';
    else if (of('marsh') > 0.65 + chance) kind = 'marsh';
    else if (of('desert') > 0.5) kind = 'desert';
    else if (of('tundra') > 0.5) kind = 'tundra';
    else if (wood > 0.5) kind = of('jungle') > 0.5 ? 'jungle' : 'forest';
    out[p] = TERRAINS.indexOf(kind);
  }
  return out;
}
