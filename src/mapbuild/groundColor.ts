import type { TerrainData } from '../import/worldData.ts';
import { latOfRow } from '../shared/geo.ts';
import { estimateClimate, LAPSE_PER_KM, rainAt, seaLevelTemp } from './estimateClimate.ts';

type Rgb = readonly [number, number, number];

const HOT_DESERT: Rgb = [201, 168, 118];
const COLD_DESERT: Rgb = [152, 140, 116];
const WARM_GRASS: Rgb = [148, 137, 80];
const COOL_GRASS: Rgb = [112, 118, 72];
const JUNGLE: Rgb = [38, 70, 30];
const LEAFY: Rgb = [62, 88, 42];
const TAIGA: Rgb = [50, 66, 46];
const TUNDRA: Rgb = [120, 114, 92];
const ROCK: Rgb = [116, 106, 96];
const SNOW: Rgb = [236, 241, 246];

/** Bare ground for each of TWC's soils, in its order. */
const SOILS: readonly Rgb[] = [
  [168, 108, 72], // ferralsols
  [126, 104, 78], // brown forest
  [92, 80, 62], // chernozems
  [156, 134, 92], // steppe
  [170, 130, 92], // Mediterranean
  [198, 158, 108], // desert
  [128, 116, 96], // podzols
  [122, 116, 96], // tundra
  [124, 114, 104], // alpine
  [92, 84, 78], // volcanic
  [118, 100, 80], // vertisols
  [142, 122, 90], // alluvial
  [88, 92, 66], // wetland
  [222, 190, 136], // dune sands
  [228, 234, 240], // ice
];

const step = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** How the land is covered, from 0 to 1. Without it, cover follows from warmth and rain. */
export interface Cover {
  trees: number;
  bare: number;
  soil: number;
}

/** The land seen from above, from yearly temperature (°C), yearly rain (mm) and height. Alpha is tree cover. */
export function groundColor(out: Uint8Array, at: number, tempC: number, rainMm: number, heightKm: number, cover?: Cover): void {
  // Rain compared with what the warmth can evaporate: 1 and above is forest, below 0.1 is desert.
  const wet = rainMm / (59 * Math.max(0, Math.min(30, tempC)) + 60);
  const hot = step(4, 21, tempC);
  const grass = cover ? 1 - cover.bare : step(0.1, 0.42, wet);
  const trees = cover ? cover.trees : step(0.42, 0.95, wet) * step(-7, 1, tempC) * (1 - step(3, 4.2, heightKm + (20 - tempC) * 0.05));
  const tundra = step(1, -6, tempC) * (cover ? 0.6 : 1);
  const rock = 0.75 * step(2.2, 4.5, heightKm);
  const snow = step(-6.5, -11, tempC);
  const soil = cover && SOILS[cover.soil];
  for (let c = 0; c < 3; c++) {
    let v = COLD_DESERT[c] + (HOT_DESERT[c] - COLD_DESERT[c]) * hot;
    if (soil) v += (soil[c] - v) * 0.7;
    v += (COOL_GRASS[c] + (WARM_GRASS[c] - COOL_GRASS[c]) * hot - v) * grass * (cover ? 0.55 + 0.35 * step(0.1, 0.5, wet) : 1);
    v += (TUNDRA[c] - v) * tundra;
    const cool = TAIGA[c] + (LEAFY[c] - TAIGA[c]) * step(1, 9, tempC);
    v += (cool + (JUNGLE[c] - cool) * step(15, 23, tempC) - v) * trees;
    v += (ROCK[c] - v) * rock * (1 - trees);
    v += (SNOW[c] - v) * snow;
    out[at + c] = v;
  }
  out[at + 3] = 255 * trees * (1 - snow);
}

/** Paints the whole map. Sea cells near land get the colour of land, so coasts have no dark fringe. */
export function paintGround(terrain: TerrainData): Uint8Array<ArrayBuffer> {
  const { heightKm, width, height, tempC, rainMm, trees, bare, soil } = terrain;
  const out = new Uint8Array(width * height * 4);
  const estimate = tempC && rainMm ? null : estimateClimate(heightKm, width, height, terrain.wetness);
  const cover: Cover = { trees: 0, bare: 0, soil: 0 };
  const covered = trees && bare && soil;
  for (let y = 0, i = 0; y < height; y++) {
    const base = seaLevelTemp(latOfRow(y, height), terrain.averageTemp);
    for (let x = 0; x < width; x++, i++) {
      const h = heightKm[i] > 0 ? heightKm[i] : 0;
      const t = estimate ? base - LAPSE_PER_KM * h : tempC![i];
      const r = estimate ? rainAt(estimate, x, y) : rainMm![i];
      if (covered && trees[i] <= 100) {
        cover.trees = trees[i] / 100;
        cover.bare = Math.min(1, bare[i] / 100);
        cover.soil = soil[i];
        groundColor(out, i * 4, t, r, h, cover);
      } else {
        groundColor(out, i * 4, t, r, h);
      }
    }
  }
  if (covered) spreadToCoast(out, heightKm, width, height);
  return out;
}

/** TWC has no plants or soils at sea, so copy the colour of a land neighbour onto each coastal sea cell. */
function spreadToCoast(out: Uint8Array, heightKm: Float32Array, width: number, height: number): void {
  const pixels = new Uint32Array(out.buffer);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (heightKm[i] > 0) continue;
      const left = y * width + ((x + width - 1) % width);
      const right = y * width + ((x + 1) % width);
      for (const j of [left, right, i - width, i + width, left - width, left + width, right - width, right + width]) {
        if (heightKm[j] > 0) {
          pixels[i] = pixels[j];
          break;
        }
      }
    }
  }
}
