import { describe, expect, it } from 'vitest';
import { BlobSource } from '../src/import/byteSource.ts';
import { JsonPicker } from '../src/import/jsonPick.ts';
import { loadNations } from '../src/import/nationData.ts';
import { TwcFile } from '../src/import/twcReader.ts';
import { loadTerrain } from '../src/import/worldData.ts';
import { buildTerrain } from '../src/mapbuild/buildTerrain.ts';
import { columnOfLon, rowOfLat, vecToLonLat } from '../src/shared/geo.ts';
import { makeTestWorld } from '../tools/makeTestWorld.ts';
import { encryptTwc, writeZip } from '../tools/twcWriter.ts';

const bytes = (s: string) => new TextEncoder().encode(s);
const open = (data: Uint8Array<ArrayBuffer>) => TwcFile.open(new BlobSource(new Blob([data]), 'test.twc'));

describe('.twc reader', () => {
  it('reads a world split over many encrypted chunks', async () => {
    const file = await open(await makeTestWorld({ width: 128, chunkSize: 10_000 }));
    expect(file.project.worldName).toBe('Test World 1');
    expect([file.width, file.height]).toEqual([128, 64]);
    const height = await file.grid(file.layer('landscape'), 'heightMap');
    expect(height).toBeInstanceOf(Float32Array);
    expect(height).toHaveLength(128 * 64);
  });

  it('gives the same data whatever the chunk size', async () => {
    const [a, b] = await Promise.all([1_000, 5_000_000].map(async (chunkSize) => {
      const file = await open(await makeTestWorld({ width: 64, chunkSize }));
      return file.grid(file.layer('landscape'), 'heightMap');
    }));
    expect(a).toEqual(b);
  });

  it('takes the plates out of data.json without the preview image', async () => {
    const file = await open(await makeTestWorld({ width: 64 }));
    const layer = file.layer('smartTectonics');
    const { plates, plateSeeds } = await file.values(layer, ['plates', 'plateSeeds']);
    expect(plates).toHaveLength(8);
    expect(plateSeeds).toHaveLength(8);
    expect(await file.values(file.layer('landscape'), ['params'])).toEqual({ params: { seaLevel: 0 } });
  });

  it('also opens a plain ZIP', async () => {
    const project = { worldName: 'Plain', canvasResolution: { width: 4, height: 2 }, layers: [] };
    const file = await open(writeZip([{ name: 'project.json', data: bytes(JSON.stringify(project)) }]));
    expect(file.project.worldName).toBe('Plain');
  });

  it('explains damaged, cut-off and unrelated files', async () => {
    const good = await makeTestWorld({ width: 64 });
    const damaged = good.slice();
    damaged[damaged.length - 40] ^= 1;
    await expect(open(damaged)).rejects.toThrow(/damaged/);
    await expect(open(good.slice(0, good.length - 500))).rejects.toThrow(/incomplete/);
    await expect(open(bytes('hello, this is just some text'))).rejects.toThrow(/not a World Crucible project/);
    await expect(open(new Uint8Array(0))).rejects.toThrow(/not a World Crucible project/);
    await expect(open(await encryptTwc(writeZip([{ name: 'notes.txt', data: bytes('x') }])))).rejects.toThrow(/not a World Crucible project/);
  });

  it('says what to do when a world has no land', async () => {
    const project = { worldName: 'Empty', canvasResolution: { width: 4, height: 2 }, layers: [{ id: 'a', type: 'drawing', name: 'Layer 1' }] };
    const file = await open(writeZip([{ name: 'project.json', data: bytes(JSON.stringify(project)) }]));
    await expect(loadTerrain(file)).rejects.toThrow(/Shapes & Tectonics/);
  });
});

describe('nations', () => {
  it('are missing until TWC has made them', async () => {
    expect(await loadNations(await open(await makeTestWorld({ width: 64 })))).toBeNull();
  });

  it('are read with their regions, cities and places', async () => {
    const file = await open(await makeTestWorld({ width: 256, nations: 6 }));
    const data = (await loadNations(file))!;
    // TWC leaves gaps in its numbers.
    expect(data.nations.map((n) => n.id)).toEqual([1, 2, 4, 5, 6, 7]);
    expect(data.nations[1]).toMatchObject({ name: 'Old Harbour', government: 'kingdom' });
    expect(data.regions.every((r) => data.nations.some((n) => n.id === r.nation))).toBe(true);
    expect(data.cities[0]).toMatchObject({ name: 'New Name', nation: 1 });
    expect(data.cities.filter((c) => c.tier === 4 || c.tier === 6)).toHaveLength(6);
    for (const c of data.cities) expect(data.nationMap[rowOfLat(c.lat, 128) * 256 + columnOfLon(c.lon, 256)]).toBe(c.nation);
    expect(data.places.map((p) => p.type)).toEqual(['ocean', 'ocean', 'sea', 'mountain', 'forest']);
    expect(new Set(data.waters!.map)).toEqual(new Set([0, 1, 2, 3]));
    expect(data.mountains).toBeNull();
    expect(Object.keys(data.minerals)).toContain('iron');
    expect((await loadTerrain(file)).steps.filter((s) => !s.present).map((s) => s.step)).toEqual(['Erosion']);
  });
});

describe('JsonPicker', () => {
  const json = JSON.stringify({ skip: { a: [1, { b: '}' }] }, 'odd "key"': 1, want: { x: [1, 2, 'a,b]}'], y: null }, text: 'he said "hi" \\', n: -1.5e3, last: true });

  it.each([1, 2, 3, 7, 1000])('finds values when the text arrives in pieces of %i bytes', (size) => {
    const picker = new JsonPicker(['want', 'text', 'n', 'last']);
    const data = bytes(json);
    for (let i = 0; i < data.length; i += size) if (!picker.push(data.subarray(i, i + size))) break;
    expect(picker.result).toEqual({ want: { x: [1, 2, 'a,b]}'], y: null }, text: 'he said "hi" \\', n: -1500, last: true });
  });

  it('stops as soon as it has everything', () => {
    const picker = new JsonPicker(['want']);
    expect(picker.push(bytes('{"want":7,'))).toBe(false);
    expect(picker.result).toEqual({ want: 7 });
  });

  it('leaves out what is not there', () => {
    const picker = new JsonPicker(['missing']);
    picker.push(bytes('{"a":1}'));
    expect(picker.result).toEqual({});
  });
});

describe('terrain build', () => {
  it('prepares a world for the map', async () => {
    const map = buildTerrain(await loadTerrain(await open(await makeTestWorld({ width: 128 }))));
    const { stats } = map;
    expect(stats.landShare).toBeGreaterThan(0.1);
    expect(stats.landShare).toBeLessThan(0.7);
    expect(stats.landmasses.reduce((sum, l) => sum + l.areaKm2, 0)).toBeCloseTo(stats.landKm2, 0);
    expect(stats.landmasses[0].areaKm2).toBeGreaterThanOrEqual(stats.landmasses.at(-1)!.areaKm2);
    expect(map.heightHalf).toHaveLength(128 * 64);
    for (let i = 0; i < map.heightKm.length; i += 7) expect(Math.abs(map.heightHalf[i] - map.heightKm[i])).toBeLessThan(0.01);
    expect(map.ground).toHaveLength(128 * 64 * 4);
    map.plates.forEach((plate, id) => {
      const [lon, lat] = vecToLonLat(...plate.center);
      expect(map.plateId![rowOfLat(lat, map.height) * map.width + columnOfLon(lon, map.width)]).toBe(id);
    });
    expect(map.steps.filter((s) => s.present).map((s) => s.step)).toEqual(['Shapes & Tectonics']);
  });
});
