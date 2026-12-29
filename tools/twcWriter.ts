/** Writes .twc files the way TWC does. Used for small test worlds and for cleaned copies of real ones. */
import { crc32, deflateRawSync } from 'node:zlib';
import { chunkAad, MAGIC_V2, projectKey } from '../src/import/decrypt.ts';

export interface ZipInput {
  name: string;
  data: Uint8Array;
  deflate?: boolean;
}

export function writeZip(files: ZipInput[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = new TextEncoder().encode(file.name);
    const body = file.deflate ? deflateRawSync(file.data) : file.data;
    const common = new Uint8Array(26);
    const c = new DataView(common.buffer);
    c.setUint16(0, 20, true);
    c.setUint16(2, 0x0800, true);
    c.setUint16(4, file.deflate ? 8 : 0, true);
    c.setUint32(10, crc32(file.data), true);
    c.setUint32(14, body.length, true);
    c.setUint32(18, file.data.length, true);
    c.setUint16(22, name.length, true);

    const local = new Uint8Array(30 + name.length);
    new DataView(local.buffer).setUint32(0, 0x04034b50, true);
    local.set(common, 4);
    local.set(name, 30);

    const central = new Uint8Array(46 + name.length);
    const d = new DataView(central.buffer);
    d.setUint32(0, 0x02014b50, true);
    d.setUint16(4, 20, true);
    central.set(common, 6);
    d.setUint32(42, offset, true);
    central.set(name, 46);

    parts.push(local, body);
    directory.push(central);
    offset += local.length + body.length;
  }
  const directorySize = directory.reduce((sum, d) => sum + d.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(12, directorySize, true);
  e.setUint32(16, offset, true);
  return concat([...parts, ...directory, end]);
}

export async function encryptTwc(zip: Uint8Array<ArrayBuffer>, chunkSize = 64 * 1024 * 1024): Promise<Uint8Array<ArrayBuffer>> {
  const key = await projectKey();
  const out: Uint8Array[] = [new TextEncoder().encode(MAGIC_V2)];
  for (let at = 0, index = 0; at < zip.length; at += chunkSize, index++) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: chunkAad(index) }, key, zip.slice(at, at + chunkSize)),
    );
    const length = new Uint8Array(4);
    new DataView(length.buffer).setUint32(0, cipher.length, true);
    out.push(length, iv, cipher);
  }
  return concat(out);
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
