/** Random access to bytes, wherever they live: a picked file, the local server or memory. */
export interface ByteSource {
  readonly name: string;
  readonly size: number;
  /** Returns a fresh, zero-offset copy, safe to view as any typed array. */
  read(start: number, end: number): Promise<Uint8Array<ArrayBuffer>>;
}

export class BlobSource implements ByteSource {
  readonly name: string;
  readonly size: number;
  private readonly blob: Blob;

  constructor(blob: Blob, name = 'world.twc') {
    this.blob = blob;
    this.size = blob.size;
    this.name = name;
  }

  async read(start: number, end: number): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await this.blob.slice(start, end).arrayBuffer());
  }
}

/** Reads a file from the local game server with HTTP range requests. */
export class HttpRangeSource implements ByteSource {
  readonly name: string;
  readonly size: number;
  private readonly url: string;

  private constructor(url: string, name: string, size: number) {
    this.url = url;
    this.name = name;
    this.size = size;
  }

  static async open(url: string, name: string): Promise<HttpRangeSource> {
    const head = await fetch(url, { method: 'HEAD' });
    if (!head.ok) throw new Error(`Could not open ${name} (${head.status}).`);
    return new HttpRangeSource(url, name, Number(head.headers.get('content-length')));
  }

  async read(start: number, end: number): Promise<Uint8Array<ArrayBuffer>> {
    if (end <= start) return new Uint8Array(0);
    const res = await fetch(this.url, { headers: { Range: `bytes=${start}-${end - 1}` } });
    if (res.status !== 206) throw new Error(`Reading ${this.name} failed (${res.status}).`);
    return new Uint8Array(await res.arrayBuffer());
  }
}
