/** Loads the ready-made world that the web version is published with. */
import type { TerrainData } from '../import/worldData.ts';
import { buildTerrain, transferables } from '../mapbuild/buildTerrain.ts';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import type { LoaderMessage } from '../workers/worldLoader.worker.ts';
import { unpackWorld } from './packedWorld.ts';

const send = (message: LoaderMessage, transfer: Transferable[] = []) => self.postMessage(message, { transfer });

self.onmessage = async ({ data: url }: MessageEvent<string>) => {
  const progress = (percent: number, message: string) => send({ type: 'progress', percent, message });
  try {
    progress(2, 'Downloading the world');
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`Could not download the world (${response.status}).`);
    const packed = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const { terrain, game } = unpackWorld(packed) as { terrain: TerrainData; game: GameWorld };
    const map = { ...buildTerrain(terrain, progress), game };
    progress(100, 'Drawing the map');
    send({ type: 'done', map }, transferables(map));
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
  self.close();
};
