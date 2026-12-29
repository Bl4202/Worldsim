import * as THREE from 'three';
import type { TerrainMap } from '../mapbuild/buildTerrain.ts';
import { DEG, lonLatToVec } from '../shared/geo.ts';
import { Rng } from '../shared/rng.ts';
import { MapView, TAN_HALF_FOV } from './mapView.ts';
import { areaColor, heightRamp, NATURAL_SEA_STOPS, RAMP_SIZE, SEA_STOPS } from './palette.ts';
import { FULLSCREEN_VERTEX, STARS_FRAGMENT, STARS_VERTEX, SURFACE_FRAGMENT } from './shaders/surface.ts';

export type MapModeId = 'natural' | 'elevation' | 'plates';
export type GuideId = 'equator' | 'tropics' | 'polar' | 'grid';

/** How the map is drawn. Strengths run from 0 (off) to 1. */
export interface MapStyle {
  mode: MapModeId;
  relief: number;
  plateLines: number;
  sunlight: number;
  guides: Record<GuideId, boolean>;
}

const MODE_CODES: Record<MapModeId, number> = { natural: 0, elevation: 1, plates: 2 };
const MAX_PLATES = 32;

/** Draws the planet. It holds no game state: the same inputs always give the same picture. */
export class MapRenderer {
  private readonly gl: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly surface: THREE.RawShaderMaterial;
  private readonly starsMaterial: THREE.RawShaderMaterial;
  private readonly stars: THREE.Points;
  private readonly textures: THREE.Texture[] = [];

  constructor(canvas: HTMLCanvasElement, map: TerrainMap) {
    THREE.ColorManagement.enabled = false;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.gl.setClearColor(0x000000, 1);

    const grid = [map.width, map.height] as const;
    const height = this.texture(new Uint16Array(map.heightHalf.buffer), ...grid, THREE.RedFormat, THREE.HalfFloatType, true);
    const ground = this.texture(map.ground, ...grid, THREE.RGBAFormat, THREE.UnsignedByteType, true);
    const cells = this.texture(map.cells, ...grid, THREE.RedIntegerFormat, THREE.UnsignedShortType, false);
    cells.internalFormat = 'R16UI';
    const ramp = (stops: typeof SEA_STOPS) => {
      const t = this.texture(heightRamp(stops), RAMP_SIZE, 1, THREE.RGBAFormat, THREE.UnsignedByteType, false);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.wrapS = THREE.ClampToEdgeWrapping;
      return t;
    };

    const perPlate = (key: 'motion' | 'center') =>
      Array.from({ length: MAX_PLATES }, (_, i) => new THREE.Vector3(...(map.plates[i]?.[key] ?? [0, 0, 0])));
    const plateColors = Array.from({ length: MAX_PLATES }, (_, i) => new THREE.Vector3(...areaColor(i).map((c) => c / 255)));

    const u = (value: unknown) => ({ value });
    this.surface = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: SURFACE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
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
        uPlaneYMax: u(1),
        uRadiusKm: u(map.radiusKm),
        uGrid: u(new THREE.Vector2(...grid)),
        uHeight: u(height),
        uGround: u(ground),
        uCells: u(cells),
        uAtlasRamp: u(ramp(SEA_STOPS)),
        uNaturalRamp: u(ramp(NATURAL_SEA_STOPS)),
        uMode: u(0),
        uRelief: u(1),
        uPlateLines: u(0),
        uSunlight: u(1),
        uSun: u(new THREE.Vector3(1, 0, 0)),
        uSky: u(new THREE.Vector3(0.35, 0.62, 1)),
        uGuides: u(new THREE.Vector4()),
        uTilt: u(map.axialTilt * DEG),
        uGridStep: u(15),
        uPlates: u(perPlate('motion')),
        uPlateCenters: u(perPlate('center')),
        uPlateColors: u(plateColors),
        uLineWidth: u(1),
      },
    });
    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const surface = new THREE.Mesh(triangle, this.surface);
    surface.frustumCulled = false;
    surface.renderOrder = 1;

    this.starsMaterial = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: STARS_VERTEX,
      fragmentShader: STARS_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      uniforms: {
        uEye: this.surface.uniforms.uEye,
        uRight: this.surface.uniforms.uRight,
        uUp: this.surface.uniforms.uUp,
        uTan: u(TAN_HALF_FOV),
        uAspect: u(1),
        uLimb: u(1),
        uPixelRatio: u(1),
      },
    });
    this.stars = new THREE.Points(starField(), this.starsMaterial);
    this.stars.frustumCulled = false;
    this.scene.add(this.stars, surface);
  }

  private texture(
    data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>,
    width: number,
    height: number,
    format: THREE.PixelFormat,
    type: THREE.TextureDataType,
    smooth: boolean,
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

  private apply(view: MapView, style: MapStyle, sun: { lon: number; lat: number }, pixelRatio: number): void {
    const u = this.surface.uniforms;
    const { eye, right, up } = view.basis();
    u.uProjection.value = view.flat?.code ?? 0;
    u.uViewSize.value.set(view.width * pixelRatio, view.height * pixelRatio);
    u.uEye.value.set(...eye);
    u.uRight.value.set(...right);
    u.uUp.value.set(...up);
    u.uDistance.value = view.cameraDistance;
    if (view.flat) {
      u.uPlaneCenter.value.set(view.lon * DEG * view.flat.kx, view.flat.yOf(view.lat * DEG));
      u.uPlanePerPx.value = view.kmPerPx / view.radiusKm / pixelRatio;
      u.uPlaneKx.value = view.flat.kx;
      u.uPlaneYMax.value = view.flat.yMax;
    }
    u.uMode.value = MODE_CODES[style.mode];
    u.uRelief.value = style.relief;
    u.uPlateLines.value = style.plateLines;
    // Night would hide the colours of the data maps, so only the natural view gets it in full.
    u.uSunlight.value = style.sunlight * (style.mode === 'natural' ? 1 : 0.55);
    u.uSun.value.set(...lonLatToVec(sun.lon, sun.lat));
    const g = style.guides;
    u.uGuides.value.set(+g.equator, +g.tropics, +g.polar, +g.grid);
    u.uGridStep.value = view.kmPerPx > 6 ? 15 : view.kmPerPx > 2 ? 5 : 1;

    this.stars.visible = !view.flat;
    this.starsMaterial.uniforms.uAspect.value = view.width / view.height;
    this.starsMaterial.uniforms.uLimb.value = Math.sqrt(1 - 1 / view.cameraDistance ** 2);
    this.starsMaterial.uniforms.uPixelRatio.value = pixelRatio;
  }

  render(view: MapView, style: MapStyle, sun: { lon: number; lat: number }, pixelRatio: number): void {
    this.gl.setPixelRatio(pixelRatio);
    this.gl.setSize(view.width, view.height, false);
    this.apply(view, style, sun, pixelRatio);
    this.gl.render(this.scene, this.camera);
  }

  /** A small round picture of the globe in a given style, for the layer cards. */
  picture(view: MapView, style: MapStyle, size = 112): string {
    const small = new MapView(view.radiusKm);
    Object.assign(small, { projection: 'globe', lon: view.lon, lat: view.lat, width: size, height: size });
    small.kmPerPx = small.wholeWorldKmPerPx * 0.9;
    const target = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
    this.apply(small, style, { lon: view.lon - 30, lat: 20 }, 1);
    this.surface.uniforms.uLineWidth.value = 2.6;
    this.stars.visible = false;
    this.gl.setRenderTarget(target);
    this.gl.clear();
    this.gl.render(this.scene, this.camera);
    const pixels = new Uint8Array(size * size * 4);
    this.gl.readRenderTargetPixels(target, 0, 0, size, size, pixels);
    this.gl.setRenderTarget(null);
    this.surface.uniforms.uLineWidth.value = 1;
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
    this.surface.dispose();
    this.starsMaterial.dispose();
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
