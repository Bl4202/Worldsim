/** Makes the ready-made world for the web version: node tools/packWeb.ts Forma2.twc */
import { openAsBlob, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { gzipSync } from 'node:zlib';
import { BlobSource } from '../src/import/byteSource.ts';
import { loadNations } from '../src/import/nationData.ts';
import { TwcFile } from '../src/import/twcReader.ts';
import { loadTerrain } from '../src/import/worldData.ts';
import { buildGameWorld } from '../src/mapbuild/gameWorld.ts';
import { packWorld, unpackWorld } from '../src/web/packedWorld.ts';

const path = process.argv[2];
if (!path) throw new Error('Name a world file: node tools/packWeb.ts Forma2.twc');

const file = await TwcFile.open(new BlobSource(await openAsBlob(path), basename(path)));
const terrain = await loadTerrain(file);
const nations = await loadNations(file);
if (!nations) throw new Error('This world has no nations yet.');
const game = buildGameWorld(terrain, nations);

// These only colour the map, so their last digits can go. It makes the download far smaller.
for (const grid of [terrain.heightKm, terrain.tempC, terrain.rainMm]) {
  if (!grid) continue;
  const bits = new Uint32Array(grid.buffer);
  for (let i = 0; i < bits.length; i++) bits[i] &= 0xfffff000;
}

const packed = packWorld({ terrain, game });
// Read it back, so a world that does not survive packing is never published.
const back = unpackWorld(packed.buffer) as { terrain: unknown; game: unknown };
const plain = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x: unknown) => (ArrayBuffer.isView(x) ? Array.from(x as Uint8Array) : x))) as unknown;
if (!isDeepStrictEqual(plain(back.game), plain(game))) throw new Error('The packed world differs from the built one.');

const out = join(import.meta.dirname, '..', 'web', 'world.bin.gz');
const small = gzipSync(packed, { level: 9 });
writeFileSync(out, small);
console.log(`${out}: ${(small.length / 1e6).toFixed(1)} MB`);
