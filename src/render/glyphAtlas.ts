import * as THREE from 'three';

export type FontId = 'nation' | 'place' | 'water' | 'icon';

/** Fonts that every Mac has, with stand-ins for other computers. */
const FONTS: Record<Exclude<FontId, 'icon'>, string> = {
  nation: '600 {}px "Avenir Next", "Segoe UI", "Helvetica Neue", sans-serif',
  place: '600 {}px "Avenir Next", "Segoe UI", "Helvetica Neue", sans-serif',
  water: 'italic 400 {}px "Hoefler Text", Georgia, "Times New Roman", serif',
};
/** Marks for cities, drawn like letters. */
export type IconId = 'capital' | 'city' | 'town' | 'village';

const EM = 56;
const PAD = 11;
const CELL = 92;
const BASELINE = PAD + 0.98 * EM;
const COLUMNS = 22;
const ROWS = 11;
const WIDTH = 2048;
const HEIGHT = 1024;

export interface Glyph {
  /** Corner of its picture in the atlas. */
  u: number;
  v: number;
  /** How far the pen moves on, in letter heights. */
  advance: number;
}

/**
 * Pictures of letters that stay sharp at any size: each pixel holds its distance to the letter's edge.
 * Letters are added the first time they are needed.
 */
export class GlyphAtlas {
  readonly texture: THREE.DataTexture;
  /** For the shaders: a letter's picture relative to its pen point, in letter heights, and its size in the atlas. */
  readonly box = new THREE.Vector3(-PAD / EM, -(CELL - BASELINE) / EM, CELL / EM);
  readonly cellUv = new THREE.Vector2(CELL / WIDTH, CELL / HEIGHT);
  private readonly pixels = new Uint8Array(WIDTH * HEIGHT);
  private readonly glyphs = new Map<string, Glyph>();
  private readonly pairs = new Map<string, number>();
  private readonly context: CanvasRenderingContext2D;

  constructor() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = CELL;
    this.context = canvas.getContext('2d', { willReadFrequently: true })!;
    this.texture = new THREE.DataTexture(this.pixels, WIDTH, HEIGHT, THREE.RedFormat, THREE.UnsignedByteType);
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = true;
    this.texture.unpackAlignment = 1;
  }

  glyph(font: FontId, char: string): Glyph {
    const key = `${font}:${char}`;
    return this.glyphs.get(key) ?? this.add(key, font, char);
  }

  /** How much closer or further apart two letters stand than their widths say, in letter heights. */
  kerning(font: FontId, a: string, b: string): number {
    const key = `${font}:${a}${b}`;
    let k = this.pairs.get(key);
    if (k === undefined) {
      this.setFont(font);
      const width = (s: string) => this.context.measureText(s).width;
      k = (width(a + b) - width(a) - width(b)) / EM;
      this.pairs.set(key, k);
    }
    return k;
  }

  /** Width of a text in letter heights. */
  width(font: FontId, text: string): number {
    let w = 0;
    let before = '';
    for (const c of text) {
      w += this.glyph(font, c).advance + (before ? this.kerning(font, before, c) : 0);
      before = c;
    }
    return w;
  }

  dispose(): void {
    this.texture.dispose();
  }

  private setFont(font: FontId): void {
    if (font !== 'icon') this.context.font = FONTS[font].replace('{}', String(EM));
  }

  private add(key: string, font: FontId, char: string): Glyph {
    const { context } = this;
    // When the atlas is full, further rare letters show as blanks instead of overwriting others.
    const slot = Math.min(this.glyphs.size, COLUMNS * ROWS - 1);
    const [x0, y0] = [(slot % COLUMNS) * CELL, Math.floor(slot / COLUMNS) * CELL];
    context.clearRect(0, 0, CELL, CELL);
    context.fillStyle = '#fff';
    this.setFont(font);
    let advance = 1;
    if (font === 'icon') drawIcon(context, char as IconId);
    else {
      advance = context.measureText(char).width / EM;
      context.fillText(char, PAD, BASELINE);
    }
    const field = distanceField(context.getImageData(0, 0, CELL, CELL).data);
    // Rows run upwards in the atlas, as they do on the map.
    for (let y = 0; y < CELL; y++) this.pixels.set(field.subarray((CELL - 1 - y) * CELL, (CELL - y) * CELL), (y0 + y) * WIDTH + x0);
    this.texture.needsUpdate = true;
    const glyph = { u: x0 / WIDTH, v: y0 / HEIGHT, advance };
    this.glyphs.set(key, glyph);
    return glyph;
  }
}

/** Icons fill one letter height, with their middle half a letter height above and right of the pen point. */
function drawIcon(context: CanvasRenderingContext2D, icon: IconId): void {
  const [cx, cy] = [PAD + EM / 2, BASELINE - EM / 2];
  context.beginPath();
  if (icon === 'capital') {
    for (let k = 0; k < 10; k++) {
      const r = (k % 2 === 0 ? 0.52 : 0.22) * EM;
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      context.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
    }
  } else {
    context.arc(cx, cy, { city: 0.4, town: 0.31, village: 0.22 }[icon] * EM, 0, 2 * Math.PI);
  }
  context.closePath();
  context.fill();
}

const FAR = 1e10;

/** Turns a drawn letter into distances to its edge: 128 on the edge, 255 deep inside, 0 far outside. */
function distanceField(rgba: Uint8ClampedArray): Uint8Array {
  const n = CELL * CELL;
  const outside = new Float64Array(n);
  const inside = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = rgba[i * 4 + 3] / 255;
    const d = 0.5 - a;
    outside[i] = a === 1 ? 0 : a === 0 ? FAR : Math.max(0, d) ** 2;
    inside[i] = a === 0 ? 0 : a === 1 ? FAR : Math.max(0, -d) ** 2;
  }
  squaredDistances(outside);
  squaredDistances(inside);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const d = Math.sqrt(outside[i]) - Math.sqrt(inside[i]);
    out[i] = Math.max(0, Math.min(255, Math.round(127.5 - (d / PAD) * 127.5)));
  }
  return out;
}

/** Exact squared distance to the nearest zero, first along columns and then along rows. */
function squaredDistances(grid: Float64Array): void {
  const f = new Float64Array(CELL);
  const parabola = new Int32Array(CELL);
  const edge = new Float64Array(CELL + 1);
  const line = (start: number, stride: number) => {
    for (let q = 0; q < CELL; q++) f[q] = grid[start + q * stride];
    let k = 0;
    parabola[0] = 0;
    edge[0] = -FAR;
    edge[1] = FAR;
    for (let q = 1; q < CELL; q++) {
      let s: number;
      do {
        const r = parabola[k];
        s = (f[q] - f[r] + q * q - r * r) / (2 * (q - r));
      } while (s <= edge[k] && --k > -1);
      k++;
      parabola[k] = q;
      edge[k] = s;
      edge[k + 1] = FAR;
    }
    k = 0;
    for (let q = 0; q < CELL; q++) {
      while (edge[k + 1] < q) k++;
      grid[start + q * stride] = (q - parabola[k]) ** 2 + f[parabola[k]];
    }
  };
  for (let x = 0; x < CELL; x++) line(x, CELL);
  for (let y = 0; y < CELL; y++) line(y * CELL, 1);
}
