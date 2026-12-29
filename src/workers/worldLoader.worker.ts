import { BlobSource, HttpRangeSource } from '../import/byteSource.ts';
import { loadNations } from '../import/nationData.ts';
import { TwcFile } from '../import/twcReader.ts';
import { loadTerrain } from '../import/worldData.ts';
import { buildTerrain, transferables, type WorldMap } from '../mapbuild/buildTerrain.ts';
import { buildGameWorld } from '../mapbuild/gameWorld.ts';
import { findSavedWorld, saveWorld } from './savedWorlds.ts';

/** A world in the game's folder, or a file the player picked. */
export type WorldSource = { url: string; name: string; size: number; modified: number } | { file: File };

export type LoaderMessage =
  | { type: 'progress'; percent: number; message: string }
  | { type: 'done'; map: WorldMap }
  | { type: 'error'; message: string };

const send = (message: LoaderMessage, transfer: Transferable[] = []) => self.postMessage(message, { transfer });

self.onmessage = async (event: MessageEvent<WorldSource>) => {
  const source = event.data;
  const progress = (percent: number, message: string) => send({ type: 'progress', percent, message });
  try {
    progress(2, 'Opening the file');
    const info = 'file' in source ? { name: source.file.name, size: source.file.size, modified: source.file.lastModified } : source;
    const file = await TwcFile.open(
      'file' in source ? new BlobSource(source.file, info.name) : await HttpRangeSource.open(new URL(source.url, self.location.origin).href, info.name),
    );
    const data = await loadTerrain(file, progress);
    const terrain = buildTerrain(data, progress);

    // A map that was built before is used again, unless the file or the way maps are built has changed.
    const key = [info.name, info.size, info.modified, __MAP_VERSION__].join('|');
    const useSaved = !import.meta.env.DEV;
    let game = useSaved ? await findSavedWorld(key) : null;
    if (!game) {
      const nations = await loadNations(file, progress);
      game = nations && buildGameWorld(data, nations, progress);
      progress(97, 'Saving the map for next time');
      if (game && useSaved) await saveWorld(key, game);
    }
    progress(100, 'Drawing the map');
    const map: WorldMap = { ...terrain, game };
    send({ type: 'done', map }, transferables(map));
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
  self.close();
};
