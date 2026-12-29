import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, openAsBlob, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import type { TwcCalendar } from '../src/import/twcReader.ts';
import type { GameWorld } from '../src/mapbuild/gameWorld.ts';
import { buildFrom } from './checkWorld.ts';

export interface ReadyWorld {
  name: string;
  calendar: TwcCalendar;
  dayHours: number;
  radiusKm: number;
  game: GameWorld;
}

/** Opens a world for tools. The map is kept in .cache, because making it takes ten seconds. */
export async function loadCached(path: string): Promise<ReadyWorld> {
  const root = join(import.meta.dirname, '..');
  const { size, mtimeMs } = statSync(path);
  const hash = createHash('sha256').update(`${basename(path)} ${size} ${mtimeMs}`);
  for (const dir of ['src/import', 'src/mapbuild', 'src/shared']) for (const f of readdirSync(join(root, dir)).sort()) hash.update(readFileSync(join(root, dir, f)));
  const file = join(root, '.cache', `${basename(path)}-${hash.digest('hex').slice(0, 12)}.map`);
  if (existsSync(file)) return deserialize(readFileSync(file)) as ReadyWorld;
  const { terrain, game } = await buildFrom(await openAsBlob(path), basename(path));
  const ready = { name: terrain.name, calendar: terrain.calendar, dayHours: terrain.dayHours, radiusKm: terrain.radiusKm, game };
  mkdirSync(join(root, '.cache'), { recursive: true });
  writeFileSync(file, serialize(ready));
  return ready;
}
