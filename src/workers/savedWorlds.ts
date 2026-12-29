import type { GameWorld } from '../mapbuild/gameWorld.ts';

/** Finished maps are kept in the browser, so each world is only built once. */
const DATABASE = 'worldsim';
const WORLDS = 'worlds';
const LAST_USED = 'lastUsed';
const KEEP = 4;

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function openStores() {
  const request = indexedDB.open(DATABASE, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(WORLDS);
    request.result.createObjectStore(LAST_USED);
  };
  const db = await done(request);
  const change = db.transaction([WORLDS, LAST_USED], 'readwrite');
  return { db, worlds: change.objectStore(WORLDS), lastUsed: change.objectStore(LAST_USED) };
}

/** The saved map for a key, or null. If the browser's storage fails, the map is simply built again. */
export async function findSavedWorld(key: string): Promise<GameWorld | null> {
  try {
    const { db, worlds, lastUsed } = await openStores();
    const world = (await done(worlds.get(key))) as GameWorld | undefined;
    if (world) await done(lastUsed.put(Date.now(), key));
    db.close();
    return world ?? null;
  } catch {
    return null;
  }
}

/** Saves a finished map and forgets the ones that were not used for longest. */
export async function saveWorld(key: string, world: GameWorld): Promise<void> {
  try {
    const { db, worlds, lastUsed } = await openStores();
    await done(worlds.put(world, key));
    await done(lastUsed.put(Date.now(), key));
    const [keys, times] = await Promise.all([done(lastUsed.getAllKeys()), done(lastUsed.getAll())]);
    const byAge = keys.map((k, i) => ({ k, time: times[i] as number })).sort((a, b) => b.time - a.time);
    for (const { k } of byAge.slice(KEEP)) {
      await done(worlds.delete(k));
      await done(lastUsed.delete(k));
    }
    db.close();
  } catch {
    // Without storage the game still works; it only builds the map again next time.
  }
}
