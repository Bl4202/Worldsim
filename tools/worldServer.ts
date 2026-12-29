/** Lets the game page read the .twc files in this folder. Read-only, and only on this computer. */
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { Plugin } from 'vite';

export interface WorldFile {
  name: string;
  size: number;
  modified: number;
}

export async function listWorlds(folder: string): Promise<WorldFile[]> {
  const names = (await readdir(folder)).filter((name) => /\.twc$/i.test(name) && !name.startsWith('.'));
  const files = await Promise.all(
    names.map(async (name) => {
      const info = await stat(join(folder, name));
      return info.isFile() ? { name, size: info.size, modified: info.mtimeMs } : null;
    }),
  );
  return files.filter((f) => f !== null).sort((a, b) => b.modified - a.modified);
}

/** Answers GET /worlds and GET or HEAD /worlds/<name>, with byte ranges. Returns false for other requests. */
export async function serveWorlds(folder: string, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
  if (path !== '/worlds' && !path.startsWith('/worlds/')) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return true;
  }
  const worlds = await listWorlds(folder);
  if (path === '/worlds') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(worlds));
    return true;
  }
  // Only names from the listing are served, so no path can lead outside the folder.
  const name = decodeURIComponent(path.slice('/worlds/'.length));
  const world = worlds.find((w) => w.name === name);
  if (!world) {
    res.writeHead(404).end();
    return true;
  }
  const headers = { 'accept-ranges': 'bytes', 'content-type': 'application/octet-stream', 'cache-control': 'no-store' };
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  const start = range ? Number(range[1]) : 0;
  const end = range?.[2] ? Math.min(Number(range[2]), world.size - 1) : world.size - 1;
  if (start > end) {
    res.writeHead(416, { 'content-range': `bytes */${world.size}` }).end();
    return true;
  }
  res.writeHead(range ? 206 : 200, {
    ...headers,
    'content-length': end - start + 1,
    ...(range ? { 'content-range': `bytes ${start}-${end}/${world.size}` } : {}),
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(join(folder, name), { start, end }).on('error', () => res.destroy()).pipe(res);
  return true;
}

export function worldServer(folder: string): Plugin {
  const handle = (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => {
    serveWorlds(folder, req, res).then((done) => done || next(), next);
  };
  return {
    name: 'worldsim-files',
    configureServer: (server) => void server.middlewares.use(handle),
    configurePreviewServer: (server) => void server.middlewares.use(handle),
  };
}
