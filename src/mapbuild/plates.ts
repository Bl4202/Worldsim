import type { Plate } from '../import/worldData.ts';
import { DEG } from '../shared/geo.ts';

type Vec3 = [number, number, number];
export type BoundaryKind = 'colliding' | 'spreading' | 'sliding';

/** Below this closing speed TWC calls a boundary neither colliding nor spreading. */
export const SLIDING_SPEED = 0.01;

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * What two plates do to each other at a point. Like TWC, this compares their motion with the direction
 * from one plate's centre to the other's, so it agrees with the mountains and trenches TWC made.
 */
export function boundaryKind(a: Plate, b: Plate, point: Vec3): BoundaryKind {
  const va = cross(a.motion, point);
  const vb = cross(b.motion, point);
  const across = b.center.map((c, i) => c - a.center[i]);
  const length = Math.hypot(...across) || 1;
  const closing = across.reduce((sum, c, i) => sum + (va[i] - vb[i]) * c, 0) / length;
  return closing > SLIDING_SPEED ? 'colliding' : closing < -SLIDING_SPEED ? 'spreading' : 'sliding';
}

/** Which way a plate carries a place: its speed to the east and to the north. */
export function plateDrift(plate: Plate, lon: number, lat: number, point: Vec3): { east: number; north: number } {
  const v = cross(plate.motion, point);
  const phi = (lon + 180) * DEG;
  const theta = (lat + 90) * DEG;
  return {
    east: v[0] * Math.sin(phi) + v[2] * Math.cos(phi),
    north: -v[0] * Math.cos(phi) * Math.cos(theta) + v[1] * Math.sin(theta) + v[2] * Math.sin(phi) * Math.cos(theta),
  };
}
