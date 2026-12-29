/** The layers that TWC adds after the terrain, in miniature: climate, plants, rivers, borders, names, wealth and cities. */
import { MINERALS } from '../src/import/nationData.ts';
import { latOfRow, lonLatToVec, lonOfColumn } from '../src/shared/geo.ts';
import { fbm3 } from '../src/shared/noise.ts';
import { Rng } from '../src/shared/rng.ts';
import type { AddLayer } from './makeTestWorld.ts';

interface Terrain {
  width: number;
  height: number;
  heightMap: Float32Array;
  count: number;
  seed: number;
  add: AddLayer;
}

const GOVERNMENTS = ['republic', 'kingdom', 'empire', 'duchy', 'principality', 'federation', 'sultanate', 'khanate', 'confederation'];
const REGION_KINDS = ['province', 'county', 'state', 'district', 'march'];
/** Land beyond this latitude belongs to nobody. */
const WILD_LAT = 66;
/** TWC leaves gaps when countries are deleted. */
const MISSING_NUMBER = 3;

export function testNations({ width, height, heightMap, count, seed, add }: Terrain): void {
  const rng = new Rng(`test nations ${seed}`);
  const size = width * height;
  const place = (i: number): [lon: number, lat: number] => [lonOfColumn(i % width, width), latOfRow(Math.floor(i / width), height)];
  const vec = Array.from({ length: size }, (_, i) => lonLatToVec(...place(i)));
  const noise = (i: number, scale: number, layer: number) => fbm3(vec[i][0] * scale, vec[i][1] * scale, vec[i][2] * scale, 3, seed * 100 + layer);
  const isLand = (i: number) => heightMap[i] > 0;
  const names = nameMaker(rng);

  // ---- climate, plants and soils ----------------------------------------------------------------------
  const annualTemperatureMap = new Float32Array(size);
  const annualPrecipitationMap = new Float32Array(size);
  const climateMap = new Uint8Array(size).fill(31);
  const grid = () => new Uint8Array(size).fill(255);
  const [formationMap, treeCover, bareCover, soilMap, fertility, wetlandType] = [grid(), grid(), grid(), grid(), grid(), grid()];
  const [pillar_agriculture, pillar_habitability] = [new Uint8Array(size), new Uint8Array(size)];
  const pots = Object.fromEntries(MINERALS.map((m) => [`pot_${m}`, grid()]));
  for (let i = 0; i < size; i++) {
    const warm = 30 - 52 * (Math.abs(place(i)[1]) / 90) ** 1.3 - 6 * Math.max(0, heightMap[i]);
    const rain = Math.max(20, 900 + 1900 * noise(i, 3, 1));
    annualTemperatureMap[i] = warm;
    annualPrecipitationMap[i] = rain;
    if (!isLand(i)) continue;
    const dry = rain < 420;
    climateMap[i] = warm < -8 ? 30 : warm < 1 ? 29 : dry ? 4 : warm > 23 ? 0 : warm > 10 ? 9 : 18;
    formationMap[i] = warm < -8 ? 14 : warm < 1 ? 12 : dry ? 11 : warm > 23 && rain > 1000 ? 0 : warm > 10 ? 4 : 7;
    treeCover[i] = warm < 1 || dry ? 0 : Math.min(95, Math.round(rain / 18));
    bareCover[i] = dry ? 80 : 5;
    soilMap[i] = dry ? 5 : warm < 1 ? 7 : 1;
    const good = Math.max(0, Math.min(1, (warm + 2) / 12)) * Math.max(0, Math.min(1, rain / 700));
    fertility[i] = Math.round(88 * good);
    wetlandType[i] = noise(i, 9, 2) > 0.34 ? 1 : 0;
    pillar_agriculture[i] = Math.round(74 * good);
    pillar_habitability[i] = Math.round(74 * Math.max(0, Math.min(1, (warm + 5) / 20)));
    MINERALS.forEach((m, k) => {
      const deposit = noise(i, 5, 10 + k);
      if (deposit > 0.18) pots[`pot_${m}`][i] = Math.min(100, Math.round(deposit * 220));
    });
  }
  add('climate', 'Climate', { climateMap, annualTemperatureMap, annualPrecipitationMap });
  add('vegetation', 'Vegetation', { formationMap, treeCover, bareCover });
  add('soils', 'Soils', { soilMap, fertility, wetlandType });
  add('resources', 'Resources', pots);
  add('rivers', 'Rivers', { vectorData: makeRivers(width, height, heightMap, rng) });

  // ---- countries and their regions --------------------------------------------------------------------
  const nearest = (i: number, seeds: number[]) => {
    const [x, y, z] = vec[i];
    const wobble = 0.05;
    const p = [x + wobble * noise(i, 6, 30), y + wobble * noise(i, 6, 31), z + wobble * noise(i, 6, 32)];
    let best = 0;
    let reach = -2;
    seeds.forEach((s, k) => {
      const d = p[0] * vec[s][0] + p[1] * vec[s][1] + p[2] * vec[s][2];
      if (d > reach) [reach, best] = [d, k];
    });
    return best;
  };
  /** Picks cells that lie far apart. */
  const spread = (cells: number[], wanted: number) => {
    const seeds = [rng.pick(cells)];
    while (seeds.length < Math.min(wanted, cells.length)) {
      const tries = Array.from({ length: 24 }, () => rng.pick(cells));
      const closest = (c: number) => Math.max(...seeds.map((s) => vec[s][0] * vec[c][0] + vec[s][1] * vec[c][1] + vec[s][2] * vec[c][2]));
      seeds.push(tries.reduce((a, b) => (closest(b) < closest(a) ? b : a)));
    }
    return seeds;
  };
  const claimed: number[] = [];
  for (let i = 0; i < size; i++) if (isLand(i) && Math.abs(place(i)[1]) < WILD_LAT) claimed.push(i);
  const capitals = spread(claimed, count);
  const owned = capitals.map((): number[] => []);
  for (const i of claimed) owned[nearest(i, capitals)].push(i);

  const countryMap = new Int32Array(size);
  const subregionMap = new Int32Array(size);
  const countryWealth = new Float32Array(count + 2).fill(-1);
  const regionWealth: number[] = [-1];
  const entities: Record<string, unknown>[] = [];
  const cities: { name: string; cell: number; tier: number; country: number; score: number }[] = [];
  const largest = owned.reduce((best, cells, k) => (cells.length > owned[best].length ? k : best), 0);
  owned.forEach((cells, k) => {
    const id = k + 1 < MISSING_NUMBER ? k + 1 : k + 2;
    for (const i of cells) countryMap[i] = id;
    countryWealth[id] = Math.round(rng.range(12, 70));
    entities.push({
      type: 'country', ref: id, parent: null, gen: names(), custom: k === 1 ? 'Old Harbour' : null, govForm: GOVERNMENTS[k % GOVERNMENTS.length], area: cells.length,
    });
    // The last country was never cut into regions, so the game has to do it.
    if (k + 1 < count) {
      const seeds = spread(cells, 1 + rng.int(5));
      const first = regionWealth.length;
      const used = new Set<number>();
      for (const i of cells) {
        const r = nearest(i, seeds);
        used.add(r);
        subregionMap[i] = first + r;
      }
      seeds.forEach((_, r) => {
        regionWealth.push(Math.round(rng.range(5, 80)));
        if (used.has(r)) entities.push({ type: 'region', ref: first + r, parent: id, gen: names(), custom: null, govForm: REGION_KINDS[k % REGION_KINDS.length], area: 1 });
      });
    }
    const others = 1 + Math.min(12, Math.floor(cells.length / 300));
    [capitals[k], ...spread(cells, others)].forEach((cell, c) => {
      if (c > 0 && cities.some((city) => city.cell === cell)) return;
      cities.push({ name: names(), cell, tier: c > 0 ? rng.pick([0, 0, 1, 1, 2, 3, 7]) : k === largest ? 6 : 4, country: id, score: rng.range(0.1, 0.9) });
    });
  });
  add('political_borders', 'Borders', { countryMap, subregionMap });

  // ---- names of nature, on TWC's own smaller grid -------------------------------------------------------
  const [labelWidth, labelHeight] = [1024, 512];
  const anchor = (i: number) => ({ anchor: vec[i], orient: 0.3, ext: [0.5, 0.2], area: 90_000 });
  const sea = Array.from({ length: size }, (_, i) => i).filter((i) => !isLand(i));
  const oceans = spread(sea, 3);
  const firstOcean = entities.length;
  oceans.forEach((cell, k) => entities.push({ type: k === 2 ? 'sea' : 'ocean', ref: k + 1, gen: `${names()} ${k === 2 ? 'Sea' : 'Ocean'}`, ...anchor(cell) }));
  const high = claimed.reduce((a, b) => (heightMap[b] > heightMap[a] ? b : a));
  entities.push({ type: 'mountain', ref: 1, gen: `${names()} Mountains`, ...anchor(high) });
  entities.push({ type: 'forest', ref: 1, gen: `${names()} Forest`, ...anchor(claimed[0]) });
  const waterLabelMap = new Uint16Array(labelWidth * labelHeight);
  for (let y = 0; y < labelHeight; y++) {
    for (let x = 0; x < labelWidth; x++) {
      const i = Math.floor((y * height) / labelHeight) * width + Math.floor((x * width) / labelWidth);
      if (!isLand(i)) waterLabelMap[y * labelWidth + x] = firstOcean + nearest(i, oceans) + 1;
    }
  }
  add('labels', 'Labels', { waterLabelMap }, { entities });
  add('wealth', 'Wealth', { countryWealth, regionWealth: Float32Array.from(regionWealth), pillar_agriculture, pillar_habitability });

  // The player renamed the first city in TWC, which is kept in project.json only.
  const cityNames = cities.map((c) => c.name);
  add('cities', 'Cities', {
    cityPos: Float32Array.from(cities.flatMap((c) => vec[c.cell])),
    cityTier: Uint8Array.from(cities, (c) => c.tier),
    cityCountry: Int32Array.from(cities, (c) => c.country),
    cityScore: Float32Array.from(cities, (c) => c.score),
    cityPixel: Int32Array.from(cities, (c) => c.cell),
  }, { cityNames }, { cityNames: ['New Name', ...cityNames.slice(1)] });
}

/** Rivers that take the shortest way to the sea and join on their way, as loose pieces from source to mouth. */
function makeRivers(width: number, height: number, heightMap: Float32Array, rng: Rng): Float32Array<ArrayBuffer> {
  const size = width * height;
  const around = (i: number) => {
    const [x, y] = [i % width, Math.floor(i / width)];
    return [y * width + ((x + 1) % width), y * width + ((x + width - 1) % width), y + 1 < height ? i + width : i, y > 0 ? i - width : i];
  };
  const down = new Int32Array(size).fill(-1);
  const steps = new Int32Array(size);
  let edge: number[] = [];
  for (let i = 0; i < size; i++) if (heightMap[i] <= 0) edge.push(i);
  const seen = new Uint8Array(size);
  for (const i of edge) seen[i] = 1;
  while (edge.length > 0) {
    const next: number[] = [];
    for (const i of rng.shuffle(edge)) {
      for (const j of around(i)) {
        if (seen[j]) continue;
        seen[j] = 1;
        down[j] = i;
        steps[j] = steps[i] + 1;
        next.push(j);
      }
    }
    edge = next;
  }
  const inland = Array.from({ length: size }, (_, i) => i).filter((i) => steps[i] >= 9);
  const flow = new Map<number, number>();
  for (let r = 0; r < 24 && inland.length > 0; r++) {
    for (let i = rng.pick(inland); i >= 0; i = down[i]) flow.set(i, Math.min(1, (flow.get(i) ?? 0) + 0.12));
  }
  const spot = (i: number) => [((i % width) + 0.5) / width, (Math.floor(i / width) + 0.5) / height, flow.get(i)!];
  return Float32Array.from([...flow.keys()].filter((i) => down[i] >= 0).flatMap((i) => [...spot(i), ...spot(down[i])]));
}

/** Gives a new pronounceable name every time. */
function nameMaker(rng: Rng): () => string {
  const used = new Set<string>();
  const syllable = () => rng.pick(['b', 'd', 'f', 'g', 'k', 'l', 'm', 'n', 'r', 's', 't', 'v', 'z', 'br', 'dr', 'kr', 'th', 'sh']) + rng.pick(['a', 'e', 'i', 'o', 'u', 'ai', 'ou']);
  return () => {
    for (;;) {
      const word = syllable() + syllable() + rng.pick(['', 'n', 'r', 's', 'm', syllable()]);
      if (used.has(word)) continue;
      used.add(word);
      return word[0].toUpperCase() + word.slice(1);
    }
  };
}
