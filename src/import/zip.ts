import type { ByteSource } from './byteSource.ts';

export interface ZipEntry {
  name: string;
  /** 0 = stored, 8 = deflate. */
  method: number;
  packedSize: number;
  size: number;
  headerOffset: number;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const SLICE = 8 * 1024 * 1024;

/** Reads single files out of a ZIP without unpacking the rest. */
export class ZipArchive {
  readonly entries: ReadonlyMap<string, ZipEntry>;
  private readonly source: ByteSource;

  private constructor(source: ByteSource, entries: Map<string, ZipEntry>) {
    this.source = source;
    this.entries = entries;
  }

  static async open(source: ByteSource): Promise<ZipArchive> {
    const bad = () => new Error('This file is not a World Crucible project (.twc).');
    if (source.size < 22) throw bad();
    const tailStart = Math.max(0, source.size - 65557);
    const tail = await source.read(tailStart, source.size);
    const view = new DataView(tail.buffer);
    let e = tail.length - 22;
    while (e >= 0 && view.getUint32(e, true) !== EOCD) e--;
    if (e < 0) throw bad();
    const count = view.getUint16(e + 10, true);
    const dirSize = view.getUint32(e + 12, true);
    const dirStart = view.getUint32(e + 16, true);

    const dir = await source.read(dirStart, dirStart + dirSize);
    const d = new DataView(dir.buffer);
    const text = new TextDecoder();
    const entries = new Map<string, ZipEntry>();
    for (let i = 0, p = 0; i < count; i++) {
      if (d.getUint32(p, true) !== CENTRAL) throw bad();
      const nameLength = d.getUint16(p + 28, true);
      const name = text.decode(dir.subarray(p + 46, p + 46 + nameLength));
      if (!name.endsWith('/')) {
        entries.set(name, {
          name,
          method: d.getUint16(p + 10, true),
          packedSize: d.getUint32(p + 20, true),
          size: d.getUint32(p + 24, true),
          headerOffset: d.getUint32(p + 42, true),
        });
      }
      p += 46 + nameLength + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
    }
    return new ZipArchive(source, entries);
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  private async locate(name: string): Promise<{ entry: ZipEntry; start: number }> {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`The project has no file called ${name}.`);
    if (entry.method !== 0 && entry.method !== 8) throw new Error(`${name} uses an unknown compression.`);
    const head = new DataView((await this.source.read(entry.headerOffset, entry.headerOffset + 30)).buffer);
    if (head.getUint32(0, true) !== LOCAL) throw new Error(`${name} could not be found in the project.`);
    const start = entry.headerOffset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    return { entry, start };
  }

  async read(name: string): Promise<Uint8Array<ArrayBuffer>> {
    const { entry, start } = await this.locate(name);
    const packed = await this.source.read(start, start + entry.packedSize);
    if (entry.method === 0) return packed;
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async text(name: string): Promise<string> {
    return new TextDecoder().decode(await this.read(name));
  }

  /** Feeds a file to `visit` piece by piece. Return false from `visit` to stop early. */
  async scan(name: string, visit: (piece: Uint8Array) => boolean): Promise<void> {
    const { entry, start } = await this.locate(name);
    if (entry.method === 8) {
      visit(await this.read(name));
      return;
    }
    for (let at = 0; at < entry.size; at += SLICE) {
      const piece = await this.source.read(start + at, start + Math.min(at + SLICE, entry.size));
      if (!visit(piece)) return;
    }
  }
}
