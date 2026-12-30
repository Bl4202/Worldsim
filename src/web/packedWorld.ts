/** One file holding a ready-made world: a JSON outline, then the number arrays it points to. */
const KINDS = { Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array, Float16Array, Float32Array, Float64Array };

interface ArrayRef {
  $array: keyof typeof KINDS;
  at: number;
  length: number;
}

const align = (n: number) => Math.ceil(n / 8) * 8;

export function packWorld(value: unknown): Uint8Array<ArrayBuffer> {
  const arrays: { at: number; bytes: Uint8Array }[] = [];
  let size = 0;
  const outline = new TextEncoder().encode(
    JSON.stringify(value, (_, v: unknown) => {
      if (ArrayBuffer.isView(v)) {
        const kind = v.constructor.name as keyof typeof KINDS;
        if (!(kind in KINDS)) throw new Error(`Cannot pack a ${kind}.`);
        const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        arrays.push({ at: size, bytes });
        const ref: ArrayRef = { $array: kind, at: size, length: (v as Uint8Array).length };
        size = align(size + bytes.length);
        return ref;
      }
      // JSON would silently turn these into something else.
      if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('Cannot pack a number that is not finite.');
      if (v instanceof Map || v instanceof Set) throw new Error('Cannot pack a Map or Set.');
      return v;
    }),
  );
  const start = align(4 + outline.length);
  const packed = new Uint8Array(start + size);
  new DataView(packed.buffer).setUint32(0, outline.length, true);
  packed.set(outline, 4);
  for (const { at, bytes } of arrays) packed.set(bytes, start + at);
  return packed;
}

export function unpackWorld(packed: ArrayBuffer): unknown {
  const length = new DataView(packed).getUint32(0, true);
  const start = align(4 + length);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(packed, 4, length)), (_, v: unknown) => {
    const ref = v as ArrayRef | null;
    if (!ref || typeof ref !== 'object' || !ref.$array) return v;
    const Kind = KINDS[ref.$array];
    // A copy, so each array owns its memory and can be handed between threads.
    return new Kind(packed.slice(start + ref.at, start + ref.at + ref.length * Kind.BYTES_PER_ELEMENT));
  });
}
