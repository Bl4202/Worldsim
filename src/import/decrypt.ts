import { BlobSource, type ByteSource } from './byteSource.ts';

/**
 * TWC wraps its project ZIP in AES-256-GCM.
 *
 * TWCENC02: magic, then per chunk: u32 length (tag included), 12-byte IV, ciphertext + 16-byte tag.
 *           The chunk index, as u32, is the additional authenticated data.
 * TWCENC01: magic, 12-byte IV, one ciphertext + tag.
 * Anything else is treated as a plain ZIP. All integers are little-endian.
 */
export const MAGIC_V1 = 'TWCENC01';
export const MAGIC_V2 = 'TWCENC02';
const KEY_TEXT = 'TWC_CRUCIBLE_SECRET_V1_KEY_PROTECTION';
const TAG = 16;
const IV = 12;
const HEADER = 4 + IV;

let keyPromise: Promise<CryptoKey> | null = null;
export function projectKey(): Promise<CryptoKey> {
  keyPromise ??= (async () => {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(KEY_TEXT));
    return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  })();
  return keyPromise;
}

export function chunkAad(index: number): Uint8Array<ArrayBuffer> {
  const aad = new Uint8Array(4);
  new DataView(aad.buffer).setUint32(0, index, true);
  return aad;
}

interface Chunk {
  /** Where the ciphertext starts in the file. */
  cipherStart: number;
  cipherLength: number;
  plainStart: number;
  plainLength: number;
  iv: Uint8Array<ArrayBuffer>;
}

/** A decrypted view of a TWCENC02 file that only decrypts the chunks it is asked for. */
class ChunkedSource implements ByteSource {
  readonly name: string;
  readonly size: number;
  private readonly source: ByteSource;
  private readonly chunks: Chunk[];
  private readonly key: CryptoKey;
  /** Two chunks of 64 MiB are enough for sequential reads that straddle a boundary. */
  private readonly cache = new Map<number, Promise<Uint8Array>>();

  constructor(source: ByteSource, chunks: Chunk[], key: CryptoKey) {
    const last = chunks[chunks.length - 1];
    this.name = source.name;
    this.size = last ? last.plainStart + last.plainLength : 0;
    this.source = source;
    this.chunks = chunks;
    this.key = key;
  }

  private chunk(index: number): Promise<Uint8Array> {
    const cached = this.cache.get(index);
    if (cached) {
      this.cache.delete(index);
      this.cache.set(index, cached);
      return cached;
    }
    const promise = this.decrypt(index);
    promise.catch(() => this.cache.delete(index));
    this.cache.set(index, promise);
    while (this.cache.size > 2) this.cache.delete(this.cache.keys().next().value!);
    return promise;
  }

  private async decrypt(index: number): Promise<Uint8Array> {
    const c = this.chunks[index];
    const cipher = await this.source.read(c.cipherStart, c.cipherStart + c.cipherLength);
    try {
      return new Uint8Array(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: c.iv, additionalData: chunkAad(index) },
          this.key,
          cipher,
        ),
      );
    } catch {
      throw new Error('This .twc file is damaged or incomplete: part of it could not be verified.');
    }
  }

  async read(start: number, end: number): Promise<Uint8Array<ArrayBuffer>> {
    const out = new Uint8Array(Math.max(0, end - start));
    let i = this.chunks.findIndex((c) => start < c.plainStart + c.plainLength);
    let at = start;
    while (at < end && i >= 0 && i < this.chunks.length) {
      const c = this.chunks[i];
      const plain = await this.chunk(i);
      const to = Math.min(end, c.plainStart + c.plainLength);
      out.set(plain.subarray(at - c.plainStart, to - c.plainStart), at - start);
      at = to;
      i++;
    }
    if (at < end) throw new Error('This .twc file ends too early: it looks incomplete.');
    return out;
  }
}

export async function openDecrypted(source: ByteSource): Promise<ByteSource> {
  const magic = new TextDecoder('latin1').decode(await source.read(0, Math.min(8, source.size)));

  if (magic === MAGIC_V2) {
    const chunks: Chunk[] = [];
    let at = 8;
    let plainStart = 0;
    while (at < source.size) {
      const head = await source.read(at, Math.min(at + HEADER, source.size));
      if (head.length < HEADER) throw new Error('This .twc file ends too early: it looks incomplete.');
      const cipherLength = new DataView(head.buffer).getUint32(0, true);
      const cipherStart = at + HEADER;
      if (cipherLength < TAG || cipherStart + cipherLength > source.size) {
        throw new Error('This .twc file ends too early: it looks incomplete.');
      }
      const plainLength = cipherLength - TAG;
      chunks.push({ cipherStart, cipherLength, plainStart, plainLength, iv: head.slice(4) });
      plainStart += plainLength;
      at = cipherStart + cipherLength;
    }
    return new ChunkedSource(source, chunks, await projectKey());
  }

  if (magic === MAGIC_V1) {
    const iv = await source.read(8, 8 + IV);
    const cipher = await source.read(8 + IV, source.size);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await projectKey(), cipher);
    return new BlobSource(new Blob([plain]), source.name);
  }

  return source;
}
