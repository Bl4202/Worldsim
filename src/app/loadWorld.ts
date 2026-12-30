import type { LoaderMessage, WorldSource } from '../workers/worldLoader.worker.ts';
import type { WorldFile } from '../../tools/worldServer.ts';
import { getApp, openWorld, setApp } from './store.ts';

export async function fetchWorlds(): Promise<WorldFile[]> {
  const response = await fetch('/worlds');
  return response.ok ? ((await response.json()) as WorldFile[]) : [];
}

/** Reads a world in the background and shows it when it is ready. */
export function loadWorld(source: WorldSource): void {
  if (getApp().screen === 'loading') return;
  run(new Worker(new URL('../workers/worldLoader.worker.ts', import.meta.url), { type: 'module' }), source);
}

/** The web version's own world. */
export function loadHostedWorld(): void {
  if (getApp().screen === 'loading') return;
  run(new Worker(new URL('../web/webLoader.worker.ts', import.meta.url), { type: 'module' }), new URL('world.bin.gz', document.baseURI).href);
}

function run(worker: Worker, request: WorldSource | string): void {
  setApp({ screen: 'loading', error: null, progress: { percent: 0, message: 'Opening the file' } });
  const fail = (message: string) => {
    worker.terminate();
    setApp({ screen: 'start', error: message });
  };
  worker.onerror = (event) => fail(event.message || 'The world could not be loaded.');
  worker.onmessage = ({ data }: MessageEvent<LoaderMessage>) => {
    if (data.type === 'progress') setApp({ progress: data });
    else if (data.type === 'error') fail(data.message);
    else {
      worker.terminate();
      openWorld(data.map);
    }
  };
  worker.postMessage(request);
}
