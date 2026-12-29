import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpRangeSource } from '../src/import/byteSource.ts';
import { serveWorlds } from '../tools/worldServer.ts';

let folder: string;
let server: Server;
let base: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'worldsim-test-'));
  await writeFile(join(folder, 'My World.twc'), 'abcdefghij');
  await writeFile(join(folder, 'secret.txt'), 'private');
  server = createServer((req, res) => {
    serveWorlds(folder, req, res).then((done) => done || res.writeHead(418).end());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.close();
  await rm(folder, { recursive: true });
});

describe('world files', () => {
  it('lists only .twc files', async () => {
    const list = await (await fetch(`${base}/worlds`)).json();
    expect(list).toMatchObject([{ name: 'My World.twc', size: 10 }]);
  });

  it('reads parts of a file', async () => {
    const source = await HttpRangeSource.open(`${base}/worlds/My%20World.twc`, 'My World.twc');
    expect(source.size).toBe(10);
    const read = async (a: number, b: number) => new TextDecoder().decode(await source.read(a, b));
    expect(await read(2, 5)).toBe('cde');
    expect(await read(8, 10)).toBe('ij');
  });

  it('serves nothing else', async () => {
    const status = async (path: string, method = 'GET') => (await fetch(base + path, { method })).status;
    expect(await status('/worlds/secret.txt')).toBe(404);
    expect(await status('/worlds/..%2Fsecret.txt')).toBe(404);
    expect(await status('/worlds/My%20World.twc', 'DELETE')).toBe(405);
    expect(await status('/index.html')).toBe(418);
  });
});
