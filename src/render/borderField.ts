import * as THREE from 'three';
import { BORDER_DISTANCE, FIND_BORDERS, SPREAD_BORDERS } from './shaders/borders.ts';
import { FULLSCREEN_VERTEX } from './shaders/surface.ts';

/** How far borders are passed along, in steps of half-size cells. Together they reach about 600 km. */
const STEPS = [16, 8, 4, 2, 1];

/** Distance from every place to the nearest national border, worked out on the graphics card. */
export class BorderField {
  private readonly gl: THREE.WebGLRenderer;
  private readonly targets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readonly result: THREE.WebGLRenderTarget;
  private readonly materials: Record<'find' | 'spread' | 'measure', THREE.RawShaderMaterial>;
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.RawShaderMaterial>;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();

  constructor(
    gl: THREE.WebGLRenderer, triangle: THREE.BufferGeometry, cells: THREE.Texture, owners: THREE.Texture,
    size: { width: number; height: number; land: number; cellKm: number },
  ) {
    this.gl = gl;
    const [w, h] = [size.width / 2, size.height / 2];
    const target = () =>
      new THREE.WebGLRenderTarget(w, h, {
        format: THREE.RGIntegerFormat, type: THREE.UnsignedShortType, internalFormat: 'RG16UI',
        minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
      });
    this.targets = [target(), target()];
    this.result = new THREE.WebGLRenderTarget(w, h, {
      format: THREE.RedFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, depthBuffer: false,
    });
    const shared = {
      uGrid: { value: new THREE.Vector2(size.width, size.height) },
      uCellKm: { value: size.cellKm },
      uCells: { value: cells },
      uOwners: { value: owners },
      uLand: { value: size.land },
      uKnown: { value: null as THREE.Texture | null },
      uStep: { value: 1 },
    };
    const material = (fragmentShader: string) =>
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: FULLSCREEN_VERTEX, fragmentShader, uniforms: shared,
        depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      });
    this.materials = { find: material(FIND_BORDERS), spread: material(SPREAD_BORDERS), measure: material(BORDER_DISTANCE) };
    this.mesh = new THREE.Mesh(triangle, this.materials.find);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  get texture(): THREE.Texture {
    return this.result.texture;
  }

  /** Call after borders have changed. */
  update(): void {
    let [from, to] = this.targets;
    this.draw(this.materials.find, from);
    const { uniforms } = this.materials.spread;
    for (const step of STEPS) {
      uniforms.uKnown.value = from.texture;
      uniforms.uStep.value = step;
      this.draw(this.materials.spread, to);
      [from, to] = [to, from];
    }
    uniforms.uKnown.value = from.texture;
    this.draw(this.materials.measure, this.result);
    this.gl.setRenderTarget(null);
  }

  private draw(material: THREE.RawShaderMaterial, target: THREE.WebGLRenderTarget): void {
    this.mesh.material = material;
    this.gl.setRenderTarget(target);
    this.gl.render(this.scene, this.camera);
  }

  dispose(): void {
    for (const t of [...this.targets, this.result]) t.dispose();
    for (const m of Object.values(this.materials)) m.dispose();
  }
}
