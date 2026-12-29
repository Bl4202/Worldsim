import * as THREE from 'three';
import type { CityInfo } from '../mapbuild/gameWorld.ts';
import { lonLatToVec } from '../shared/geo.ts';
import type { GlyphAtlas, IconId } from './glyphAtlas.ts';
import { letterQuads, type MapNames } from './mapNames.ts';
import { MapView, TAN_HALF_FOV } from './mapView.ts';
import { LABEL_VERTEX, LETTER_FRAGMENT } from './shaders/overlay.ts';

interface CityLook {
  icon: IconId;
  /** Size of the mark and the letters in screen pixels. */
  mark: number;
  text: number;
  /** The city appears when a pixel covers fewer km than this. */
  fromKm: number;
}

/** How cities look, by TWC's city class. */
const LOOKS: readonly CityLook[] = [
  { icon: 'village', mark: 9, text: 10.5, fromKm: 1.3 },
  { icon: 'town', mark: 10, text: 11, fromKm: 2.4 },
  { icon: 'city', mark: 10, text: 11.5, fromKm: 4 },
  { icon: 'city', mark: 11.5, text: 12, fromKm: 6 },
  { icon: 'capital', mark: 13, text: 12.5, fromKm: 11 },
  { icon: 'city', mark: 13, text: 13, fromKm: 12 },
  { icon: 'capital', mark: 15, text: 13.5, fromKm: 13 },
  { icon: 'village', mark: 9, text: 10.5, fromKm: 1.3 },
];
/** Marks of seats of government, and of cities that were one until their nation fell. */
const CAPITAL_LOOK = LOOKS[4];
const LARGE_CAPITAL_LOOK = LOOKS[6];
const FORMER_LOOK = LOOKS[3];
const FORMER_LARGE_LOOK = LOOKS[5];
const MOST_LABELS = 170;
const MOST_LETTERS = 6000;
const FADE_MS = 140;
const INK = [1, 0.985, 0.94];
const CAPITAL_INK = [1, 0.86, 0.5];
/** City names are a little see-through, like the other names. */
const NAME_ALPHA = 0.9;
/** No city shows while a pixel covers more km than this. */
const FIRST_FROM_KM = Math.max(...LOOKS.map((l) => l.fromKm));

/** A rectangle on the screen: left, top, right, bottom. */
export type Box = [x0: number, y0: number, x1: number, y1: number];

const clearOf = ([x0, y0, x1, y1]: Box, boxes: readonly Box[]) => boxes.every((b) => x0 >= b[2] || x1 <= b[0] || y0 >= b[3] || y1 <= b[1]);
const nameBox = (left: number, middle: number, width: number, height: number): Box =>
  [left - 3, middle - height * 0.7, left + width + 3, middle + height * 0.7];

/**
 * Where the name of a city goes: right of its mark. If the name of a nation or state is written there, it moves
 * to the left, below, above or to a corner. Returns its left edge and middle, or null if it has to be left out.
 * Other cities leave no choice: a name whose own place they have taken is left out, so as not to crowd the map.
 */
export function nameSpot(
  x: number, y: number, mark: number, width: number, height: number, cities: readonly Box[], names: readonly Box[],
): [left: number, middle: number] | null {
  const beside = mark / 2 + 2;
  const over = mark / 2 + height * 0.7 + 1;
  const spots: [number, number][] = [
    [x + beside, y], [x - beside - width, y], [x - width / 2, y + over], [x - width / 2, y - over],
    [x, y + over], [x, y - over], [x - width, y + over], [x - width, y - over],
  ];
  if (!clearOf(nameBox(...spots[0], width, height), cities)) return null;
  return spots.find((s) => {
    const box = nameBox(...s, width, height);
    return clearOf(box, cities) && clearOf(box, names);
  }) ?? null;
}

/** City marks and names. More appear as you zoom in, and names never cover each other. */
export class CityLabels {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial>;
  private readonly atlas: GlyphAtlas;
  private readonly cities: { id: number; tier: number; vec: [number, number, number]; name: string; look: CityLook; width: number }[];
  /** How visible each city's mark and name are now, from 0 to 1. */
  private readonly markShown: Float32Array;
  private readonly nameShown: Float32Array;
  /** Where each city's name last stood, from the city, so that it fades out in the same place. */
  private readonly nameAt: Float32Array;
  private readonly buffers: Record<'center' | 'pen' | 'cell' | 'look', THREE.InstancedBufferAttribute>;
  private last = 0;

  constructor(atlas: GlyphAtlas, cities: CityInfo[], uniforms: Record<string, THREE.IUniform>) {
    this.atlas = atlas;
    const rank = [0, 1, 2, 3, 5, 4, 6, 0];
    this.cities = cities
      .map((c, id) => ({ ...c, id }))
      .sort((a, b) => rank[b.tier] - rank[a.tier] || b.score - a.score)
      .map((c) => ({ id: c.id, tier: c.tier, vec: lonLatToVec(c.lon, c.lat), name: c.name, look: LOOKS[c.tier] ?? LOOKS[0], width: atlas.width('place', c.name) }));
    this.markShown = new Float32Array(cities.length);
    this.nameShown = new Float32Array(cities.length);
    this.nameAt = new Float32Array(cities.length * 2);
    const buffer = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(MOST_LETTERS * size), size).setUsage(THREE.DynamicDrawUsage);
    this.buffers = { center: buffer(3), pen: buffer(3), cell: buffer(2), look: buffer(4) };
    const geometry = letterQuads();
    for (const [key, b] of Object.entries(this.buffers)) geometry.setAttribute(key, b);
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: LABEL_VERTEX, fragmentShader: LETTER_FRAGMENT,
      depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { ...uniforms, uAtlas: { value: atlas.texture }, uBox: { value: atlas.box }, uCellUv: { value: atlas.cellUv } },
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /** Stars belong to the cities that nations are ruled from now. */
  setCapitals(capitals: ReadonlySet<number>): void {
    for (const c of this.cities) {
      const large = c.tier === 5 || c.tier === 6;
      if (capitals.has(c.id)) c.look = large ? LARGE_CAPITAL_LOOK : CAPITAL_LOOK;
      else c.look = c.tier === 4 ? FORMER_LOOK : c.tier === 6 ? FORMER_LARGE_LOOK : LOOKS[c.tier] ?? LOOKS[0];
    }
  }

  /** Chooses which cities to show in this view. Returns true while some are still fading in or out. */
  update(view: MapView, strength: number, now: number, names: MapNames | null): boolean {
    const change = Math.min(1, Math.max(0, now - this.last) / FADE_MS);
    this.last = now;
    const project = quickProjector(view);
    const taken: Box[] = [];
    // City names stay off the names of nations and states.
    const written: Box[] = [];
    if (strength > 0 && view.kmPerPx < FIRST_FROM_KM) {
      names?.eachLetter(view.radiusKm / view.groundKmPerPx, (place, reach) => {
        const at = project(place);
        if (!at || at[0] < -200 || at[1] < -40 || at[0] > view.width + 200 || at[1] > view.height + 40) return;
        written.push([at[0] - reach, at[1] - reach, at[0] + reach, at[1] + reach]);
      });
    }
    let letters = 0;
    let labels = 0;
    let fading = false;
    const move = (shown: Float32Array, i: number, to: number) => {
      const d = to - shown[i];
      shown[i] = Math.abs(d) <= change ? to : shown[i] + Math.sign(d) * change;
      if (shown[i] !== to) fading = true;
      return shown[i];
    };
    const { center, pen, cell, look } = this.buffers;
    const put = (vec: readonly number[], glyph: { u: number; v: number }, x: number, y: number, size: number, color: readonly number[], alpha: number) => {
      if (letters >= MOST_LETTERS) return;
      center.array.set(vec, letters * 3);
      pen.array.set([x, y, size], letters * 3);
      cell.array.set([glyph.u, glyph.v], letters * 2);
      look.array.set([color[0], color[1], color[2], alpha], letters * 4);
      letters++;
    };

    for (let i = 0; i < this.cities.length; i++) {
      const c = this.cities[i];
      const wanted = strength > 0 && view.kmPerPx < c.look.fromKm;
      if (!wanted && this.markShown[i] === 0) continue;
      const at = project(c.vec);
      const m = c.look.mark;
      if (!at || at[0] < -160 || at[1] < -20 || at[0] > view.width + 20 || at[1] > view.height + 20) {
        this.markShown[i] = this.nameShown[i] = 0;
        continue;
      }
      const [x, y] = at;
      const showMark = wanted && clearOf([x - m * 0.35, y - m * 0.35, x + m * 0.35, y + m * 0.35], taken);
      const mark = move(this.markShown, i, showMark ? 1 : 0);
      const [w, h] = [c.width * c.look.text, c.look.text];
      const spot = showMark && labels < MOST_LABELS ? nameSpot(x, y, m, w, h, taken, written) : null;
      if (showMark) taken.push([x - m * 0.5, y - m * 0.5, x + m * 0.5, y + m * 0.5]);
      if (spot) {
        taken.push(nameBox(spot[0], spot[1], w, h));
        // Letters are placed upwards from the city, but the screen counts downwards.
        this.nameAt.set([spot[0] - x, y - spot[1]], i * 2);
        labels++;
      }
      const name = move(this.nameShown, i, spot ? 1 : 0);
      const color = c.look.icon === 'capital' ? CAPITAL_INK : INK;
      if (mark > 0) put(c.vec, this.atlas.glyph('icon', c.look.icon), -m / 2, -m / 2, m, color, mark * strength);
      if (name <= 0) continue;
      let at_ = this.nameAt[i * 2];
      let before = '';
      for (const letter of c.name) {
        const glyph = this.atlas.glyph('place', letter);
        if (before) at_ += this.atlas.kerning('place', before, letter) * c.look.text;
        put(c.vec, glyph, at_, this.nameAt[i * 2 + 1] - h * 0.34, c.look.text, INK, name * strength * NAME_ALPHA);
        at_ += glyph.advance * c.look.text;
        before = letter;
      }
    }
    this.mesh.geometry.instanceCount = letters;
    for (const b of Object.values(this.buffers)) {
      b.clearUpdateRanges();
      b.addUpdateRange(0, letters * b.itemSize);
      b.needsUpdate = true;
    }
    return fading;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** The same as MapView.project for many places at once: screen pixels, or null behind the globe. */
export function quickProjector(view: MapView): (vec: readonly number[]) => [number, number] | null {
  const { eye, right, up } = view.basis();
  const { width, height, flat } = view;
  if (flat) {
    const perPx = view.kmPerPx / view.radiusKm;
    const middle = flat.yOf((view.lat * Math.PI) / 180);
    const lon0 = (view.lon * Math.PI) / 180;
    return ([x, y, z]) => {
      const turn = Math.atan2(z, -x) - Math.PI - lon0;
      const dLon = turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI));
      return [width / 2 + (dLon * flat.kx) / perPx, height / 2 - (flat.yOf(Math.asin(Math.max(-1, Math.min(1, y)))) - middle) / perPx];
    };
  }
  const d = view.cameraDistance;
  return ([x, y, z]) => {
    const facing = x * eye[0] + y * eye[1] + z * eye[2];
    if (facing <= 1 / d + 0.02) return null;
    const scale = height / 2 / (TAN_HALF_FOV * (d - facing));
    return [
      width / 2 + (x * right[0] + y * right[1] + z * right[2]) * scale,
      height / 2 - (x * up[0] + y * up[1] + z * up[2]) * scale,
    ];
  };
}
