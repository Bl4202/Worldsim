import * as THREE from 'three';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import { lonLatToVec } from '../shared/geo.ts';
import { RIVER_FRAGMENT, RIVER_VERTEX } from './shaders/overlay.ts';

/** Rivers as lines that are wider where they carry more water. */
export class RiverLines {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial>;

  constructor({ points, start }: GameWorld['rivers'], uniforms: Record<string, THREE.IUniform>) {
    const from: number[] = [];
    const to: number[] = [];
    /** A point on the planet and its flow. */
    const point = (i: number) => [...lonLatToVec(points[i * 3] * 360 - 180, points[i * 3 + 1] * 180 - 90), points[i * 3 + 2]];
    for (let r = 0; r + 1 < start.length; r++) {
      for (let i = start[r]; i + 1 < start[r + 1]; i++) {
        from.push(...point(i));
        to.push(...point(i + 1));
      }
    }
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
    geometry.setAttribute('from', new THREE.InstancedBufferAttribute(new Float32Array(from), 4));
    geometry.setAttribute('to', new THREE.InstancedBufferAttribute(new Float32Array(to), 4));
    geometry.instanceCount = from.length / 4;
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: RIVER_VERTEX, fragmentShader: RIVER_FRAGMENT,
      depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        ...uniforms,
        uWidths: { value: new THREE.Vector2(0.7, 3) },
        uColor: { value: new THREE.Vector3(0.2, 0.45, 0.68) },
        uStrength: { value: 1 },
      },
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
