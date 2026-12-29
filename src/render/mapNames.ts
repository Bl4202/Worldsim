import * as THREE from 'three';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import { bendHeight, type NameShape, tangentPlane } from '../mapbuild/nameFit.ts';
import type { Rgb } from '../mapbuild/nationColors.ts';
import type { FontId, GlyphAtlas } from './glyphAtlas.ts';
import { LETTER_FRAGMENT, NAME_VERTEX } from './shaders/overlay.ts';

export const NAME_KINDS = ['nation', 'state', 'water', 'land', 'lake'] as const;
export type NameKind = (typeof NAME_KINDS)[number];

/**
 * Letter heights in screen pixels between which each kind of name can be read: fades in from a to b, out from c to d.
 * Nations also make way for their states, see NAME_VERTEX.
 */
const FADE: Record<NameKind, [number, number, number, number]> = {
  nation: [6, 9, 100, 150],
  state: [8.5, 11.5, 60, 95],
  water: [7, 10, 90, 150],
  land: [8, 11, 70, 120],
  lake: [8, 11, 60, 100],
};
const DARK_INK: Rgb = [24, 22, 26];
const LIGHT_INK: Rgb = [250, 246, 236];
const SEA_INK: Rgb = [214, 232, 246];
/** Space between the letters of state names, in letter heights. Other names are spread along their lines. */
const STATE_SPACING = 0.03;
/** Natural features worth naming, and how strongly. */
const LANDS = new Set(['mountain', 'desert', 'forest', 'savanna', 'tundra', 'wetland']);

interface MapName {
  text: string;
  font: FontId;
  kind: NameKind;
  shape: NameShape;
  ink: Rgb;
  strength: number;
  /** Letter height of the nation a state belongs to. */
  nationSize?: number;
}

const brightness = ([r, g, b]: Rgb) => (0.3 * r + 0.55 * g + 0.15 * b) / 255;

/** Names written on the land and sea, bent to fit their areas. They grow with the map as you zoom in. */
export class MapNames {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial>;
  private readonly atlas: GlyphAtlas;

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
        uDarkInk: { value: false },
        uFade: { value: NAME_KINDS.map((k) => new THREE.Vector4(...FADE[k])) },
        uShow: { value: NAME_KINDS.map(() => 1) },
      },
    });
    this.mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  /** Strength of each kind of name, from 0 to 1. Dark ink suits maps that are not in the colours of the nations. */
  setShow(show: Record<NameKind, number>, darkInk: boolean): void {
    const u = this.mesh.material.uniforms;
    u.uShow.value = NAME_KINDS.map((k) => show[k]);
    u.uDarkInk.value = darkInk;
  }

  setWorld(game: GameWorld): void {
    const names: MapName[] = [];
    for (const p of game.places) {
      const kind = p.type === 'lake' ? 'lake' : p.type === 'ocean' || p.type === 'sea' ? 'water' : 'land';
      if (kind !== 'land') names.push({ text: p.name, font: 'water', kind, shape: p.label, ink: SEA_INK, strength: 0.85 });
      else if (LANDS.has(p.type)) names.push({ text: p.name, font: 'place', kind, shape: p.label, ink: LIGHT_INK, strength: 0.8 });
    }
    for (const s of game.states) {
      const nation = game.nations[s.nation];
      const ink = brightness(nation?.color ?? [150, 150, 150]) < 0.42 ? LIGHT_INK : DARK_INK;
      names.push({ text: s.name, font: 'place', kind: 'state', shape: s.label, ink, strength: 1, nationSize: nation?.label.size ?? 1 });
    }
    // Small nations are written last, so a large neighbour's name never covers them.
    for (const n of [...game.nations].sort((a, b) => b.label.size - a.label.size)) {
      names.push({ text: n.name.toUpperCase(), font: 'nation', kind: 'nation', shape: n.label, ink: brightness(n.color) < 0.42 ? LIGHT_INK : DARK_INK, strength: 0.86 });
    }
    this.write(names);
  }

  private write(names: MapName[]): void {
    const letters = names.reduce((n, { text }) => n + text.length, 0);
    const data = {
      center: new Float32Array(letters * 3), along: new Float32Array(letters * 3), up: new Float32Array(letters * 3),
      cell: new Float32Array(letters * 2), look: new Float32Array(letters * 4), info: new Float32Array(letters * 4),
    };
    let i = 0;
    for (const name of names) {
      const { shape } = name;
      const chars = [...name.text];
      const natural = this.atlas.width(name.font, name.text);
      const spread = (shape.length / shape.size - natural) / Math.max(1, chars.length - 1);
      const spacing = name.kind === 'state' ? STATE_SPACING : Math.max(0.03, spread);
      const total = natural + spacing * (chars.length - 1);
      const size = Math.min(shape.size, Math.max(shape.length, natural * shape.size * 0.9) / total);
      const length = total * size;
      const plane = tangentPlane(shape.lon, shape.lat);
      const [cos, sin] = [Math.cos(shape.angle), Math.sin(shape.angle)];
      const middle = name.font === 'nation' ? 0.36 : 0.27;
      const spot = (p: number, q: number) => plane.vec(p * cos - q * sin, p * sin + q * cos);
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
        data.along.set(center.map((v, k) => ((ahead[k] - v) / 1e-3) * size), i * 3);
        data.up.set(center.map((v, k) => ((above[k] - v) / 1e-3) * size), i * 3);
        data.cell.set([glyph.u, glyph.v], i * 2);
        data.look.set([...name.ink.map((v) => v / 255), name.strength], i * 4);
        data.info.set([size, NAME_KINDS.indexOf(name.kind), glyph.advance / 2, name.nationSize ?? 0], i * 4);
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
