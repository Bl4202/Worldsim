import * as THREE from 'three';
import type { WorldMap } from '../mapbuild/buildTerrain.ts';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import { NONE } from '../mapbuild/grid.ts';
import { provinceCount } from '../mapbuild/provinces.ts';
import { DEG, lonLatToVec } from '../shared/geo.ts';
import { Rng } from '../shared/rng.ts';
import { BorderField } from './borderField.ts';
import { CityLabels } from './cityLabels.ts';
import { GlyphAtlas } from './glyphAtlas.ts';
import { MapNames } from './mapNames.ts';
import { MapView, TAN_HALF_FOV } from './mapView.ts';
import { areaColor, heightRamp, NATURAL_SEA_STOPS, RAMP_SIZE, SEA_STOPS } from './palette.ts';
import { RiverLines } from './riverLines.ts';
import { FULLSCREEN_VERTEX, STARS_FRAGMENT, STARS_VERTEX, SURFACE_FRAGMENT } from './shaders/surface.ts';

export type GuideId = 'equator' | 'tropics' | 'polar' | 'grid';
const BASES = ['natural', 'elevation', 'plates', 'areas'] as const;

/** How the map is drawn. Strengths run from 0 (off) to 1. */
export interface MapStyle {
  base: (typeof BASES)[number];
  /** For the base 'areas': red, green, blue and strength of every province. */
  areas: Uint8Array<ArrayBuffer> | null;
  /** The same for the thin stripes on land that a foreign army holds. */
  stripes: Uint8Array<ArrayBuffer> | null;
  /** Coloured band along national borders. */
  glow: number;
  borders: number;
  /** Names of nations and states, or of mountains, deserts and forests. */
  names: { nations: number; nature: number };
  cities: number;
  armies: number;
  rivers: number;
  relief: number;
  plateLines: number;
  sunlight: number;
  guides: Record<GuideId, boolean>;
}

/** States and nations to point out, or -1. */
export interface Highlight {
  state: number;
  nation: number;
  hoveredState: number;
}

const MAX_PLATES = 32;
/** Province tables are pictures this many provinces wide. */
const TABLE_WIDTH = 256;
const ALPHA_BLENDING = {
  depthTest: false,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;
const fadeBetween = (from: number, to: number, x: number) => Math.max(0, Math.min(1, (x - from) / (to - from)));

/** Draws the planet. It holds no game state: the same inputs always give the same picture. */
export class MapRenderer {
  private readonly gl: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly pickScene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly surface: THREE.RawShaderMaterial;
  private readonly starsMaterial: THREE.RawShaderMaterial;
  private readonly stars: THREE.Points;
  private readonly textures: THREE.Texture[] = [];
  private readonly areaTexture: THREE.DataTexture;
  private readonly stripeTexture: THREE.DataTexture;
  private readonly ownerTexture: THREE.DataTexture;
  private readonly borderField: BorderField | null = null;
  private readonly pickTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly pickPixel = new Uint8Array(4);
  private readonly atlas = new GlyphAtlas();
  private readonly rivers: RiverLines | null = null;
  private readonly names: MapNames | null = null;
  private readonly cities: CityLabels | null = null;
  private areasShown: Uint8Array | null = null;
  private stripesShown: Uint8Array | null = null;

  constructor(canvas: HTMLCanvasElement, map: WorldMap) {
    THREE.ColorManagement.enabled = false;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.gl.setClearColor(0x000000, 1);

    const { game } = map;
    const grid = [map.width, map.height] as const;
    const height = this.texture(new Uint16Array(map.heightHalf.buffer), ...grid, THREE.RedFormat, THREE.HalfFloatType, true);
    const ground = this.texture(map.ground, ...grid, THREE.RGBAFormat, THREE.UnsignedByteType, true);
    // Without nations, all land is one province and all water another.
    const provinces = game?.cells ?? Uint16Array.from(map.heightKm, (km) => (km > 0 ? 0 : 1));
    const cells = this.numbers(provinces, ...grid, THREE.RedIntegerFormat, THREE.UnsignedShortType, 'R16UI');
    const plates = this.numbers(map.plateId ?? new Uint8Array(map.width * map.height), ...grid, THREE.RedIntegerFormat, THREE.UnsignedByteType, 'R8UI');
    const land = game?.provinces.land ?? 1;
    const water = game ? land + game.provinces.sea : 2;
    const rows = Math.ceil((game ? provinceCount(game.provinces) : 2) / TABLE_WIDTH);
    this.ownerTexture = this.numbers(new Uint16Array(TABLE_WIDTH * rows * 2).fill(NONE), TABLE_WIDTH, rows, THREE.RGIntegerFormat, THREE.UnsignedShortType, 'RG16UI');
    const colors = () => this.texture(new Uint8Array(TABLE_WIDTH * rows * 4), TABLE_WIDTH, rows, THREE.RGBAFormat, THREE.UnsignedByteType, false);
    this.areaTexture = colors();
    this.stripeTexture = colors();
    const ramp = (stops: typeof SEA_STOPS) => {
      const t = this.texture(heightRamp(stops), RAMP_SIZE, 1, THREE.RGBAFormat, THREE.UnsignedByteType, false);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.wrapS = THREE.ClampToEdgeWrapping;
      return t;
    };

    const perPlate = (key: 'motion' | 'center') =>
      Array.from({ length: MAX_PLATES }, (_, i) => new THREE.Vector3(...(map.plates[i]?.[key] ?? [0, 0, 0])));
    const plateColors = Array.from({ length: MAX_PLATES }, (_, i) => new THREE.Vector3(...areaColor(i).map((c) => c / 255)));

    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    if (game) {
      this.borderField = new BorderField(this.gl, triangle, cells, this.ownerTexture, {
        width: map.width, height: map.height, land, cellKm: (Math.PI * map.radiusKm) / map.height,
      });
    }

    const u = (value: unknown) => ({ value });
    /** What everything on the map needs to know about the view. */
    const view = {
      uProjection: u(0),
      uViewSize: u(new THREE.Vector2()),
      uEye: u(new THREE.Vector3()),
      uRight: u(new THREE.Vector3()),
      uUp: u(new THREE.Vector3()),
      uDistance: u(3),
      uTan: u(TAN_HALF_FOV),
      uPlaneCenter: u(new THREE.Vector2()),
      uPlanePerPx: u(1),
      uPlaneKx: u(1),
      uSunlight: u(1),
      uSun: u(new THREE.Vector3(1, 0, 0)),
      uPx: u(1),
      uKmPerPx: u(1),
      uPxPerRad: u(1),
    };
    this.surface = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: SURFACE_FRAGMENT,
      ...ALPHA_BLENDING,
      uniforms: {
        ...view,
        uPlaneYMax: u(1),
        uRadiusKm: u(map.radiusKm),
        uGrid: u(new THREE.Vector2(...grid)),
        uHeight: u(height),
        uGround: u(ground),
        uCells: u(cells),
        uPlateCells: u(plates),
        uAtlasRamp: u(ramp(SEA_STOPS)),
        uNaturalRamp: u(ramp(NATURAL_SEA_STOPS)),
        uLand: u(land),
        uWater: u(water),
        uOwners: u(this.ownerTexture),
        uAreaColors: u(this.areaTexture),
        uStripes: u(this.stripeTexture),
        uBorderKm: u(this.borderField?.texture ?? height),
        uBorders: u(new THREE.Vector4()),
        uGlow: u(0),
        uSelected: u(new THREE.Vector2(-1, -1)),
        uHovered: u(-1),
        uPick: u(false),
        uPixelOffset: u(new THREE.Vector2()),
        uMode: u(0),
        uRelief: u(1),
        uPlateLines: u(0),
        uSky: u(new THREE.Vector3(0.35, 0.62, 1)),
        uGuides: u(new THREE.Vector4()),
        uTilt: u(map.axialTilt * DEG),
        uGridStep: u(15),
        uPlates: u(perPlate('motion')),
        uPlateCenters: u(perPlate('center')),
        uPlateColors: u(plateColors),
      },
    });
    const surface = new THREE.Mesh(triangle, this.surface);
    surface.renderOrder = 1;
    const pickSurface = new THREE.Mesh(triangle, this.surface);
    surface.frustumCulled = pickSurface.frustumCulled = false;
    this.pickScene.add(pickSurface);

    this.starsMaterial = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: STARS_VERTEX,
      fragmentShader: STARS_FRAGMENT,
      ...ALPHA_BLENDING,
      blendDst: THREE.OneFactor,
      uniforms: { ...view, uAspect: u(1), uLimb: u(1), uPixelRatio: view.uPx },
    });
    this.stars = new THREE.Points(starField(), this.starsMaterial);
    this.stars.frustumCulled = false;
    this.scene.add(this.stars, surface);

    if (game) {
      this.rivers = new RiverLines(game.rivers, view);
      this.names = new MapNames(this.atlas, view);
      this.cities = new CityLabels(this.atlas, game.cities, view);
      this.scene.add(this.rivers.mesh, this.names.mesh, this.cities.mesh);
      this.setWorld(game);
    }
  }

  /** Tells the map who owns what and what everything is called. Call it again whenever that changes. */
  setWorld(game: GameWorld): void {
    this.names?.setWorld(game);
    this.cities?.setCapitals(new Set(game.nations.filter((n) => n.states.length > 0).map((n) => ((n.seat ?? -1) >= 0 ? n.seat! : n.capital))));
    const table = this.ownerTexture.image.data as Uint16Array;
    let moved = false;
    game.provinces.state.forEach((state, p) => {
      const nation = state === NONE ? NONE : game.states[state].nation;
      moved ||= table[p * 2 + 1] !== nation;
      table[p * 2] = state;
      table[p * 2 + 1] = nation;
    });
    if (!moved) return;
    this.ownerTexture.needsUpdate = true;
    this.borderField?.update();
  }

  private texture(
    data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>, width: number, height: number,
    format: THREE.PixelFormat, type: THREE.TextureDataType, smooth: boolean,
  ): THREE.DataTexture {
    const t = new THREE.DataTexture(data, width, height, format, type);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.magFilter = smooth ? THREE.LinearFilter : THREE.NearestFilter;
    t.minFilter = smooth ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter;
    t.generateMipmaps = smooth;
    t.anisotropy = smooth ? 8 : 1;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    this.textures.push(t);
    return t;
  }

  /** A table of whole numbers for the shaders. */
  private numbers(
    data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>, width: number, height: number,
    format: THREE.PixelFormat, type: THREE.TextureDataType, internal: THREE.PixelFormatGPU,
  ): THREE.DataTexture {
    const t = this.texture(data, width, height, format, type, false);
    t.internalFormat = internal;
    return t;
  }

  private apply(view: MapView, style: MapStyle, sun: { lon: number; lat: number }, pixelRatio: number, highlight: Highlight): void {
    const u = this.surface.uniforms;
    const { eye, right, up } = view.basis();
    u.uProjection.value = view.flat?.code ?? 0;
    u.uViewSize.value.set(view.width * pixelRatio, view.height * pixelRatio);
    u.uEye.value.set(...eye);
    u.uRight.value.set(...right);
    u.uUp.value.set(...up);
    u.uDistance.value = view.cameraDistance;
    u.uPx.value = pixelRatio;
    u.uKmPerPx.value = view.kmPerPx;
    u.uPxPerRad.value = view.radiusKm / view.groundKmPerPx;
    if (view.flat) {
      u.uPlaneCenter.value.set(view.lon * DEG * view.flat.kx, view.flat.yOf(view.lat * DEG));
      u.uPlanePerPx.value = view.kmPerPx / view.radiusKm / pixelRatio;
      u.uPlaneKx.value = view.flat.kx;
      u.uPlaneYMax.value = view.flat.yMax;
    }
    u.uMode.value = BASES.indexOf(style.base);
    u.uRelief.value = style.relief;
    u.uPlateLines.value = style.plateLines;
    // Night would hide the colours of the data maps, so only the natural view gets it in full.
    u.uSunlight.value = style.sunlight * (style.base === 'natural' ? 1 : 0.55);
    u.uSun.value.set(...lonLatToVec(sun.lon, sun.lat));
    const g = style.guides;
    u.uGuides.value.set(+g.equator, +g.tropics, +g.polar, +g.grid);
    const km = view.kmPerPx;
    u.uGridStep.value = km > 6 ? 15 : km > 2 ? 5 : 1;

    const fill = (texture: THREE.DataTexture, colors: Uint8Array) => {
      (texture.image.data as Uint8Array).set(colors);
      texture.needsUpdate = true;
    };
    if (style.areas && style.areas !== this.areasShown) fill(this.areaTexture, (this.areasShown = style.areas));
    if (style.stripes && style.stripes !== this.stripesShown) fill(this.stripeTexture, (this.stripesShown = style.stripes));
    // Finer borders appear as you come closer.
    const lines = this.borderField ? style.borders : 0;
    u.uBorders.value.set(0.92 * lines, 0.55 * lines * fadeBetween(11, 6, km), 0.3 * lines * fadeBetween(3.4, 1.9, km), 0.16 * lines * fadeBetween(4, 2, km));
    u.uGlow.value = style.glow;
    u.uSelected.value.set(highlight.state, highlight.nation);
    u.uHovered.value = highlight.hoveredState;

    if (this.rivers) this.rivers.mesh.material.uniforms.uStrength.value = style.rivers;
    this.names?.setShow({
      nation: style.names.nations, state: style.names.nations, land: style.names.nature,
      water: Math.max(style.names.nations, style.names.nature), lake: Math.max(style.names.nations, style.names.nature),
    });
    this.stars.visible = !view.flat;
    this.starsMaterial.uniforms.uAspect.value = view.width / view.height;
    this.starsMaterial.uniforms.uLimb.value = Math.sqrt(1 - 1 / view.cameraDistance ** 2);
  }

  /** Draws one frame. Returns true while labels are still fading in or out. */
  render(view: MapView, style: MapStyle, sun: { lon: number; lat: number }, pixelRatio: number, highlight: Highlight, now: number): boolean {
    this.gl.setPixelRatio(pixelRatio);
    this.gl.setSize(view.width, view.height, false);
    this.apply(view, style, sun, pixelRatio, highlight);
    const fading = this.cities?.update(view, style.cities, now, this.names) ?? false;
    this.gl.render(this.scene, this.camera);
    return fading;
  }

  /** The province under a pixel exactly as it is drawn, or null for the sky and for worlds without nations. */
  pick(view: MapView, style: MapStyle, x: number, y: number, pixelRatio: number): number | null {
    if (!this.borderField) return null;
    this.apply(view, style, { lon: 0, lat: 0 }, pixelRatio, { state: -1, nation: -1, hoveredState: -1 });
    const u = this.surface.uniforms;
    u.uPick.value = true;
    u.uPixelOffset.value.set(x * pixelRatio, (view.height - y) * pixelRatio);
    this.gl.setRenderTarget(this.pickTarget);
    this.gl.render(this.pickScene, this.camera);
    this.gl.readRenderTargetPixels(this.pickTarget, 0, 0, 1, 1, this.pickPixel);
    this.gl.setRenderTarget(null);
    u.uPick.value = false;
    u.uPixelOffset.value.set(0, 0);
    const province = this.pickPixel[0] + this.pickPixel[1] * 256;
    return province === NONE ? null : province;
  }

  /** A small round picture of the globe in a given style, for the layer cards. */
  picture(view: MapView, style: MapStyle, size = 112): string {
    const small = new MapView(view.radiusKm);
    Object.assign(small, { projection: 'globe', lon: view.lon, lat: view.lat, width: size, height: size });
    small.kmPerPx = small.wholeWorldKmPerPx * 0.9;
    const target = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
    this.apply(small, style, { lon: view.lon - 30, lat: 20 }, 1, { state: -1, nation: -1, hoveredState: -1 });
    this.surface.uniforms.uPx.value = 2.6;
    const extras = [this.stars, this.rivers?.mesh, this.names?.mesh, this.cities?.mesh].filter((o) => o !== undefined);
    for (const o of extras) o.visible = false;
    this.gl.setRenderTarget(target);
    this.gl.clear();
    this.gl.render(this.scene, this.camera);
    const pixels = new Uint8Array(size * size * 4);
    this.gl.readRenderTargetPixels(target, 0, 0, size, size, pixels);
    this.gl.setRenderTarget(null);
    for (const o of extras) o.visible = true;
    target.dispose();

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d')!;
    const image = context.createImageData(size, size);
    for (let y = 0; y < size; y++) image.data.set(pixels.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
    context.putImageData(image, 0, 0);
    return canvas.toDataURL();
  }

  dispose(): void {
    for (const t of this.textures) t.dispose();
    for (const part of [this.borderField, this.rivers, this.names, this.cities, this.atlas, this.pickTarget, this.surface, this.starsMaterial]) part?.dispose();
    this.stars.geometry.dispose();
    this.gl.dispose();
  }
}

function starField(): THREE.BufferGeometry {
  const rng = new Rng('stars');
  const count = 2600;
  const position = new Float32Array(count * 3);
  const star = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const y = rng.range(-1, 1);
    const a = rng.range(0, 2 * Math.PI);
    const r = Math.sqrt(1 - y * y);
    position.set([r * Math.cos(a), y, r * Math.sin(a)], i * 3);
    // Most stars are faint; a few are bright, and tints run from warm to blue.
    const bright = 0.22 + 0.78 * rng.float() ** 5;
    const warm = rng.float();
    star.set([bright * (0.75 + 0.25 * warm), bright * 0.88, bright * (1.05 - 0.3 * warm), 1.3 + 1.9 * bright], i * 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('star', new THREE.BufferAttribute(star, 4));
  return geometry;
}
