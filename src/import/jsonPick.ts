/**
 * Picks a few top-level values out of a JSON object without parsing the rest.
 *
 * TWC sometimes saves a whole preview image as JSON (481 MB in one real project), so parsing
 * a layer's data.json in full can exhaust the browser's memory.
 */
export class JsonPicker {
  readonly result: Record<string, unknown> = {};
  private readonly wanted: Set<string>;
  private depth = 0;
  private inString = false;
  private escaped = false;
  /** Top level only: are we reading a key (true) or a value (false)? */
  private readingKey = true;
  private keyBytes: number[] = [];
  private collect: Uint8Array[] | null = null;
  private currentKey = '';
  private done = false;

  constructor(keys: Iterable<string>) {
    this.wanted = new Set(keys);
  }

  /** Returns false once everything wanted has been found. */
  push(piece: Uint8Array): boolean {
    if (this.done) return false;
    let from = 0;
    const n = piece.length;
    for (let i = 0; i < n; i++) {
      const c = piece[i];
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (c === 92) this.escaped = true;
        else if (c === 34) this.inString = false;
        if (this.depth === 1 && this.readingKey && this.inString) this.keyBytes.push(c);
        continue;
      }
      switch (c) {
        case 34: // "
          this.inString = true;
          if (this.depth === 1 && this.readingKey) this.keyBytes = [];
          break;
        case 58: // :
          if (this.depth === 1 && this.readingKey) {
            this.readingKey = false;
            this.currentKey = new TextDecoder().decode(Uint8Array.from(this.keyBytes));
            if (this.wanted.has(this.currentKey)) {
              this.collect = [];
              from = i + 1;
            }
          }
          break;
        case 123: // {
        case 91: // [
          this.depth++;
          break;
        case 125: // }
        case 93: // ]
          if (this.depth === 1) {
            this.finishValue(piece, from, i);
            this.done = true;
            return false;
          }
          this.depth--;
          break;
        case 44: // ,
          if (this.depth === 1) {
            this.finishValue(piece, from, i);
            this.readingKey = true;
            if (this.wanted.size === 0) {
              this.done = true;
              return false;
            }
          }
          break;
      }
    }
    if (this.collect) this.collect.push(piece.slice(from));
    return true;
  }

  private finishValue(piece: Uint8Array, from: number, to: number): void {
    if (!this.collect) return;
    this.collect.push(piece.slice(from, to));
    const parts = this.collect as Uint8Array<ArrayBuffer>[];
    this.collect = null;
    const total = parts.reduce((sum, p) => sum + p.length, 0);
    const all = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    this.result[this.currentKey] = JSON.parse(new TextDecoder().decode(all));
    this.wanted.delete(this.currentKey);
  }
}
