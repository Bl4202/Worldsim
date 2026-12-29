import * as THREE from 'three';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import { bendHeight, type NameShape, tangentPlane } from '../mapbuild/nameFit.ts';
import type { Rgb } from '../mapbuild/nationColors.ts';
import type { FontId, GlyphAtlas } from './glyphAtlas.ts';
import { LETTER_FRAGMENT, NAME_VERTEX } from './shaders/overlay.ts';

export const NAME_KINDS = ['nation', 'state', 'water', 'land', 'lake'] as const;
export type NameKind = (typeof NAME_KINDS)[number];

/**
 * Letter heights in screen pixels between which each kind of name shows. A name is either there or not,
 * because a half faded one looks like a fault. Nations also make way for their states, see NAME_VERTEX.
 */
const RANGE: Record<NameKind, [from: number, to: number]> = {
  // Names stop growing on screen, so those of states can stay when you come close.
  nation: [7.5, 125], state: [10, 750], water: [8.5, 120], land: [9.5, 95], lake: [9.5, 80],
};
/** How much smaller than their room names are drawn, and their largest letter height on screen in pixels. */
const SIZE: Record<NameKind, [scale: number, most: number]> = {
  nation: [0.6, 27], state: [0.85, 13], water: [1, 18], land: [1, 15], lake: [1, 14],
};
/** Large names are not drawn with letters smaller than this on screen, in pixels. */
const LEAST = 10;
/** Coming closer, a nation's name makes way for its states once its letters are this tall, or this many pixels span a radian. */
const HANDOVER: [letterPx: number, pxPerRad: number] = [54, 4400];
const LIGHT_INK: Rgb = [250, 246, 236];
const SEA_INK: Rgb = [214, 232, 246];
/** Space between the letters of nation and state names, in letter heights. Names of nature are spread out. */
const SPACING: Partial<Record<NameKind, number>> = { nation: 0.07, state: 0.03 };
/** Natural features worth naming, and how strongly. */
const LANDS = new Set(['mountain', 'desert', 'forest', 'savanna', 'tundra', 'wetland']);

interface MapName {
  text: string;
  font: FontId;
  kind: NameKind;
  shape: NameShape;
  ink: Rgb;
  strength: number;
  /** For a state, the letter height that its nation's name is written with. */
  nationSize?: number;
}

/** One letter of a nation or state name, for city names to keep out of. */
interface Letter {
  kind: 'nation' | 'state';
  /** Letter heights of this name and of its nation, in radians. */
  size: number;
  nationSize: number;
  /** Middles of the name and of this letter. */
  mid: [number, number, number];
  at: [number, number, number];
}

/** Names written on the land and sea, bent to fit their areas. They grow as you zoom in, up to a point. */
export class MapNames {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial>;
  private readonly atlas: GlyphAtlas;
  private letters: Letter[] = [];
  private show: Record<NameKind, number> = { nation: 1, state: 1, water: 1, land: 1, lake: 1 };

  constructor(atlas: GlyphAtlas, uniforms: Record<string, THREE.IUniform>) {
    this.atlas = atlas;
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: NAME_VERTEX, fragmentShader: LETTER_FRAGMENT,
      depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        ...uniforms,
        uAtlas: { value: atlas.texture },
        uBox: { value: atlas.box },
        uCellUv: { value: atlas.cellUv },
        uHalo: { value: 0.35 },
        uSize: { value: NAME_KINDS.map((k) => new THREE.Vector2(...SIZE[k])) },
        uRange: { value: NAME_KINDS.map((k) => new THREE.Vector2(...RANGE[k])) },
        uHandover: { value: new THREE.Vector2(...HANDOVER) },
        uLeast: { value: LEAST },
        uShow: { value: NAME_KINDS.map(() => 1) },
      },
    });
    this.mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  /** Strength of each kind of name, from 0 to 1. */
  setShow(show: Record<NameKind, number>): void {
    this.show = show;
    this.mesh.material.uniforms.uShow.value = NAME_KINDS.map((k) => show[k]);
  }

  setWorld(game: GameWorld): void {
    const names: MapName[] = [];
    // All names are a little see-through, so that the land shows.
    for (const p of game.places) {
      const kind = p.type === 'lake' ? 'lake' : p.type === 'ocean' || p.type === 'sea' ? 'water' : 'land';
      if (kind !== 'land') names.push({ text: p.name, font: 'water', kind, shape: p.label, ink: SEA_INK, strength: 0.82 });
      else if (LANDS.has(p.type)) names.push({ text: p.name, font: 'place', kind, shape: p.label, ink: LIGHT_INK, strength: 0.75 });
    }
    // A nation's states must make way at the height its letters really have, which can be less than its room's.
    const heights = game.nations.map((n) => this.fit(n.name.toUpperCase(), 'nation', 'nation', n.label).size);
    for (const s of game.states) {
      const nationSize = heights[s.nation] ?? 1;
      names.push({ text: s.name, font: 'place', kind: 'state', shape: s.label, ink: LIGHT_INK, strength: 0.82, nationSize });
    }
    // Small nations are written last, so a large neighbour's name never covers them.
    for (const n of game.nations.filter((n) => n.states.length > 0).sort((a, b) => b.label.size - a.label.size)) {
      names.push({ text: n.name.toUpperCase(), font: 'nation', kind: 'nation', shape: n.label, ink: LIGHT_INK, strength: 0.7 });
    }
    this.write(names);
  }

  /**
   * Calls back with the middle of every letter of a nation or state name that shows at this zoom, and how far
   * the letter reaches from it in screen pixels. Sizes and places are worked out as NAME_VERTEX does.
   */
  eachLetter(pxPerRad: number, visit: (place: [number, number, number], reach: number) => void): void {
    for (const { kind, size, nationSize, mid, at } of this.letters) {
      const px = size * pxPerRad;
      const gone = (kind === 'nation' ? size : nationSize) * pxPerRad >= HANDOVER[0] || pxPerRad >= HANDOVER[1];
      if (!this.show[kind] || px < RANGE[kind][0] || px > RANGE[kind][1] || gone === (kind === 'nation')) continue;
      const k = Math.max(Math.min(SIZE[kind][0], SIZE[kind][1] / px), Math.min(1, LEAST / px));
      const [x, y, z] = mid.map((m, i) => m + (at[i] - m) * k);
      const out = Math.hypot(x, y, z);
      visit([x / out, y / out, z / out], 0.4 * k * px);
    }
  }

  /** How a name's letters fill its room: their height, the space between them and the length they take. */
  private fit(text: string, font: FontId, kind: NameKind, shape: NameShape) {
    const chars = [...text];
    const natural = this.atlas.width(font, text);
    const spread = (shape.length / shape.size - natural) / Math.max(1, chars.length - 1);
    const spacing = SPACING[kind] ?? Math.max(0.03, spread);
    const total = natural + spacing * (chars.length - 1);
    const size = Math.min(shape.size, Math.max(shape.length, natural * shape.size * 0.9) / total);
    return { chars, spacing, size, length: total * size };
  }

  private write(names: MapName[]): void {
    this.letters = [];
    const letters = names.reduce((n, { text }) => n + text.length, 0);
    const data = {
      center: new Float32Array(letters * 3), along: new Float32Array(letters * 3), up: new Float32Array(letters * 3),
      cell: new Float32Array(letters * 2), look: new Float32Array(letters * 4), info: new Float32Array(letters * 4),
      mid: new Float32Array(letters * 3),
    };
    let i = 0;
    for (const name of names) {
      const { shape } = name;
      const { chars, spacing, size, length } = this.fit(name.text, name.font, name.kind, shape);
      const plane = tangentPlane(shape.lon, shape.lat);
      const [cos, sin] = [Math.cos(shape.angle), Math.sin(shape.angle)];
      const middle = name.font === 'nation' ? 0.36 : 0.27;
      const spot = (p: number, q: number) => plane.vec(p * cos - q * sin, p * sin + q * cos);
      // The name shrinks around this point when it is drawn smaller than its room.
      const mid = spot(0, bendHeight(0, shape.bend) * length);
      let pen = 0;
      let before = '';
      for (const c of chars) {
        const glyph = this.atlas.glyph(name.font, c);
        if (before) pen += this.atlas.kerning(name.font, before, c);
        const t = ((pen + glyph.advance / 2) * size) / length - 0.5;
        const [p, q] = [t * length, bendHeight(t, shape.bend) * length];
        const turn = Math.atan(-8 * shape.bend * t);
        const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
        const down = middle * size;
        const center = spot(p + dy * down, q - dx * down);
        const ahead = spot(p + dy * down + dx * 1e-3, q - dx * down + dy * 1e-3);
        const above = spot(p + dy * down - dy * 1e-3, q - dx * down + dx * 1e-3);
        data.center.set(center, i * 3);
        data.mid.set(mid, i * 3);
        data.along.set(center.map((v, k) => ((ahead[k] - v) / 1e-3) * size), i * 3);
        data.up.set(center.map((v, k) => ((above[k] - v) / 1e-3) * size), i * 3);
        data.cell.set([glyph.u, glyph.v], i * 2);
        data.look.set([...name.ink.map((v) => v / 255), name.strength], i * 4);
        data.info.set([size, NAME_KINDS.indexOf(name.kind), glyph.advance / 2, name.nationSize ?? 0], i * 4);
        if (name.kind === 'nation' || name.kind === 'state') {
          const at = center.map((v, k) => v + data.up[i * 3 + k] * middle) as Letter['at'];
          this.letters.push({ kind: name.kind, size, nationSize: name.nationSize ?? 0, mid, at });
        }
        pen += glyph.advance + spacing;
        before = c;
        i++;
      }
    }
    this.mesh.geometry.dispose();
    const geometry = letterQuads();
    for (const [key, array] of Object.entries(data)) geometry.setAttribute(key, new THREE.InstancedBufferAttribute(array, array.length / letters));
    geometry.instanceCount = i;
    this.mesh.geometry = geometry;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** A geometry with one square, to be repeated for every letter. */
export function letterQuads(): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  return geometry;
}
