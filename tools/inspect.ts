/** Prints what a .twc file contains: node tools/inspect.ts [file] */
import { openAsBlob } from 'node:fs';
import { basename } from 'node:path';
import { BlobSource } from '../src/import/byteSource.ts';
import { loadNations } from '../src/import/nationData.ts';
import { TwcFile } from '../src/import/twcReader.ts';
import { loadTerrain } from '../src/import/worldData.ts';
import { buildTerrain } from '../src/mapbuild/buildTerrain.ts';

const path = process.argv[2] ?? 'World.twc';
const t0 = performance.now();
const since = () => `${((performance.now() - t0) / 1000).toFixed(2)}s`;

const file = await TwcFile.open(new BlobSource(await openAsBlob(path), basename(path)));
console.log(`${file.name}: "${file.project.worldName}", ${file.width}x${file.height}  [${since()}]`);
for (const layer of file.project.layers) {
  console.log(`  ${layer.type.padEnd(20)} ${layer.name.padEnd(26)} ${(await file.bufferNames(layer)).join(', ')}`);
}
const terrain = await loadTerrain(file);
console.log(`terrain loaded  [${since()}]`);
for (const s of terrain.steps) console.log(`  ${s.present ? 'yes' : ' - '}  ${s.group.padEnd(10)} ${s.step}`);
const map = buildTerrain(terrain);
const s = map.stats;
console.log(`land ${(100 * s.landShare).toFixed(1)}% = ${(s.landKm2 / 1e6).toFixed(1)} M km2, heights ${s.minKm.toFixed(2)} to ${s.maxKm.toFixed(2)} km`);
console.log(`highest at ${s.highest.map((v) => v.toFixed(1))}, deepest at ${s.deepest.map((v) => v.toFixed(1))} (lon, lat)`);
console.log(`landmasses ${s.landmasses.length}, largest ${s.landmasses.slice(0, 5).map((l) => (l.areaKm2 / 1e6).toFixed(2)).join(', ')} M km2`);
console.log(`plates ${terrain.plates.length} defined, ${new Set(terrain.plateId ?? []).size} on the map  [${since()}]`);

const data = await loadNations(file);
if (data) {
  console.log(`${data.nations.length} countries, ${data.regions.length} regions, ${data.cities.length} cities  [${since()}]`);
  const types = Map.groupBy(data.places, (p) => p.type);
  console.log(`named places: ${[...types].map(([type, all]) => `${all.length} ${type}`).join(', ')}`);
} else {
  console.log('no countries yet');
}
