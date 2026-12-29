/** Makes a small world in TWC's format: node tools/makeTestWorld.ts out.twc [width] [seed] [nations] */
import { writeFileSync } from 'node:fs';
import { latOfRow, lonLatToVec, lonOfColumn } from '../src/shared/geo.ts';
import { fbm3 } from '../src/shared/noise.ts';
import { Rng } from '../src/shared/rng.ts';
import type { NumberArray, TwcLayer } from '../src/import/twcReader.ts';
import { testNations } from './testNations.ts';
import { encryptTwc, writeZip, type ZipInput } from './twcWriter.ts';

export interface TestWorldOptions {
  width?: number;
  seed?: number;
  /** Bytes per encrypted chunk. Small values test files with many chunks. */
  chunkSize?: number;
  /** With nations, the world has every layer of a finished one. Its cells are 10 km wide, as in full-size worlds. */
  nations?: number;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Adds a layer: its arrays, its other values, and what TWC also keeps about it in project.json. */
export type AddLayer = (
  type: string, name: string, arrays: Record<string, NumberArray>, data?: Record<string, unknown>, renamed?: Record<string, unknown>,
) => void;

export async function makeTestWorld({ width = 256, seed = 1, chunkSize = 50_000, nations = 0 }: TestWorldOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const height = width / 2;
  const n = width * height;
  const rng = new Rng(`test world ${seed}`);

  const plates = Array.from({ length: 8 }, (_, id) => {
    const axis = lonLatToVec(rng.range(-180, 180), rng.range(-80, 80));
    return {
      seed: lonLatToVec(rng.range(-180, 180), rng.range(-70, 70)),
      twc: { id: id + 1, eulerPole: { x: axis[0], y: axis[1], z: axis[2] }, angularVelocity: rng.range(0.2, 1) },
    };
  });
  // TWC stores plate seeds in a mirrored space with z up.
  const plateSeeds = plates.map(({ seed: [x, y, z] }, id) => ({ x: -x, y: z, z: -y, id }));

  const heightMap = new Float32Array(n);
  const plateIdBuffer = new Int32Array(n);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const [px, py, pz] = lonLatToVec(lonOfColumn(x, width), latOfRow(y, height));
      const continents = fbm3(px * 1.6 + 7, py * 1.6, pz * 1.6, 5, seed) * 2.2 - 0.12;
      const ridges = 1 - Math.abs(fbm3(px * 4, py * 4 + 3, pz * 4, 4, seed + 50));
      heightMap[i] = continents > 0 ? continents * 1.5 + continents * ridges ** 6 * 6 : continents * 9;
      let best = -2;
      plates.forEach(({ seed }, id) => {
        const d = seed[0] * px + seed[1] * py + seed[2] * pz;
        if (d > best) {
          best = d;
          plateIdBuffer[i] = id;
        }
      });
    }
  }

  const files: ZipInput[] = [];
  const layers: TwcLayer[] = [];
  const add: AddLayer = (type, name, arrays, data = {}, renamed = {}) => {
    const id = `layer-${type}`;
    const deflate = type === 'landscape';
    layers.push({ id, type, name, visible: true, opacity: 1, ...renamed });
    const buffers: Record<string, { file: string; type: string }> = {};
    for (const [key, array] of Object.entries(arrays)) {
      buffers[key] = { file: `${key}.bin`, type: array.constructor.name };
      files.push({ name: `data/${id}/${key}.bin`, data: new Uint8Array(array.buffer, array.byteOffset, array.byteLength), deflate });
    }
    files.push({ name: `data/${id}/manifest.json`, data: text(JSON.stringify({ buffers })) });
    files.push({ name: `data/${id}/data.json`, data: text(JSON.stringify(data)), deflate });
  };

  add('smartTectonics', 'Smart Tectonics', { plateIdBuffer }, { plates: plates.map((p) => p.twc), plateSeeds, note: 'keys with "quotes", {braces} and [brackets]' });
  // TWC sometimes leaves a preview image in here as plain JSON, so the test world has one too.
  const previewImgData = Array.from({ length: 20_000 }, (_, i) => i % 256);
  add('landscape', 'Landscape', { heightMap }, { previewImgData, params: { seaLevel: 0 } });
  if (nations > 0) testNations({ width, height, heightMap, count: nations, seed, add });

  const project = {
    worldName: `Test World ${seed}`,
    planetDiameter: nations > 0 ? (width * 10) / Math.PI : 12742,
    axialTilt: 23.5,
    averageTemperature: 15,
    globalWetness: 1,
    canvasResolution: { width, height },
    calendar: {
      yearLength: 365,
      months: MONTHS.map((name, i) => ({ name, days: MONTH_DAYS[i] })),
      weekEnabled: true,
      weekDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
      epoch: { year: 1, dayOfYear: 0, hour: 0 },
      equinoxDay: 79,
    },
    liveYear: 1,
    windsSettings: { dayHours: 24 },
    layers,
  };
  files.unshift({ name: 'project.json', data: text(JSON.stringify(project)), deflate: true });
  return encryptTwc(writeZip(files), chunkSize);
}

const text = (s: string) => new TextEncoder().encode(s);

if (import.meta.main) {
  const [out = 'test-world.twc', width = '1024', seed = '1', nations = '0'] = process.argv.slice(2);
  writeFileSync(out, await makeTestWorld({ width: Number(width), seed: Number(seed), nations: Number(nations), chunkSize: 1 << 20 }));
  console.log(`Wrote ${out}`);
}
