import { BlobSource, HttpRangeSource } from '../import/byteSource.ts';
import { TwcFile } from '../import/twcReader.ts';
import { loadTerrain } from '../import/worldData.ts';
import { buildTerrain, transferables, type TerrainMap } from '../mapbuild/buildTerrain.ts';

/** A world in the game's folder, or a file the player picked. */
export type WorldSource = { url: string; name: string } | { file: File };

export type LoaderMessage =
  | { type: 'progress'; percent: number; message: string }
  | { type: 'done'; map: TerrainMap }
  | { type: 'error'; message: string };

const send = (message: LoaderMessage, transfer: Transferable[] = []) => self.postMessage(message, { transfer });

self.onmessage = async (event: MessageEvent<WorldSource>) => {
  const progress = (percent: number, message: string) => send({ type: 'progress', percent, message });
  try {
    progress(2, 'Opening the file');
    const source =
      'file' in event.data
        ? new BlobSource(event.data.file, event.data.file.name)
        : await HttpRangeSource.open(new URL(event.data.url, self.location.origin).href, event.data.name);
    const map = buildTerrain(await loadTerrain(await TwcFile.open(source), progress), progress);
    progress(100, 'Drawing the map');
    send({ type: 'done', map }, transferables(map));
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
