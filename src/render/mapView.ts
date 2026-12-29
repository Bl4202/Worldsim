import { DEG, lonLatToVec, vecToLonLat } from '../shared/geo.ts';

export type ProjectionId = 'globe' | 'miller' | 'equirectangular' | 'equal-area';
type Vec3 = [number, number, number];

/** Flat maps: x = longitude * kx, y = yOf(latitude), in radians and planet radii. */
interface FlatProjection {
  /** Number the shader uses for this projection. The globe is 0. */
  code: number;
  kx: number;
  yMax: number;
  yOf(lat: number): number;
  latOf(y: number): number;
}

const COS30 = Math.cos(30 * DEG);
const millerY = (lat: number) => 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * lat));

export const FLAT: Record<Exclude<ProjectionId, 'globe'>, FlatProjection> = {
  equirectangular: { code: 1, kx: 1, yMax: Math.PI / 2, yOf: (lat) => lat, latOf: (y) => y },
  miller: {
    code: 2,
    kx: 1,
    yMax: millerY(Math.PI / 2),
    yOf: millerY,
    latOf: (y) => 2.5 * (Math.atan(Math.exp(0.8 * y)) - Math.PI / 4),
  },
  'equal-area': {
    code: 3,
    kx: COS30,
    yMax: 1 / COS30,
    yOf: (lat) => Math.sin(lat) / COS30,
    latOf: (y) => Math.asin(Math.max(-1, Math.min(1, y * COS30))),
  },
};

/** Half the camera's vertical opening angle, as a tangent (35 degrees in all). */
export const TAN_HALF_FOV = Math.tan(17.5 * DEG);
const MIN_KM_PER_PX = 0.4;
const wrapLon = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Where the player is looking, and how places on the planet map to pixels on screen. */
export class MapView {
  projection: ProjectionId = 'globe';
  lon = 0;
  lat = 0;
  /** Kilometres per screen pixel in the middle of the globe, or at the equator of a flat map. */
  kmPerPx = 14;
  width = 1;
  height = 1;
  readonly radiusKm: number;

  constructor(radiusKm: number) {
    this.radiusKm = radiusKm;
  }

  get flat(): FlatProjection | null {
    return this.projection === 'globe' ? null : FLAT[this.projection];
  }

  /** Distance from the planet's centre to the camera, in planet radii. */
  get cameraDistance(): number {
    return 1 + (this.kmPerPx * this.height) / (2 * this.radiusKm * TAN_HALF_FOV);
  }

  /** Zoom that shows the whole globe, or a flat map from edge to edge. */
  get wholeWorldKmPerPx(): number {
    if (this.flat) return this.maxKmPerPx;
    const reach = 0.88 * Math.min(1, this.width / this.height) * TAN_HALF_FOV;
    const distance = 1 / Math.sin(Math.atan(reach));
    return ((distance - 1) * 2 * this.radiusKm * TAN_HALF_FOV) / this.height;
  }

  get maxKmPerPx(): number {
    if (this.flat) return (2 * Math.PI * this.flat.kx * this.radiusKm) / this.width;
    return ((7 - 1) * 2 * this.radiusKm * TAN_HALF_FOV) / this.height;
  }

  /** Keeps the view inside the world. Call after any change. */
  clamp(): void {
    this.kmPerPx = Math.max(MIN_KM_PER_PX, Math.min(this.maxKmPerPx, this.kmPerPx));
    this.lon = wrapLon(this.lon);
    const flat = this.flat;
    if (!flat) {
      this.lat = Math.max(-89, Math.min(89, this.lat));
      return;
    }
    const half = (this.height / 2) * (this.kmPerPx / this.radiusKm);
    const room = Math.max(0, flat.yMax - half);
    const y = Math.max(-room, Math.min(room, flat.yOf(Math.max(-89.9, Math.min(89.9, this.lat)) * DEG)));
    this.lat = flat.latOf(y) / DEG;
  }

  /** The camera: its direction from the planet's centre, and which way is right and up on screen. */
  basis(): { eye: Vec3; right: Vec3; up: Vec3 } {
    const phi = (this.lon + 180) * DEG;
    const theta = (this.lat + 90) * DEG;
    return {
      eye: lonLatToVec(this.lon, this.lat),
      right: [Math.sin(phi), 0, Math.cos(phi)],
      up: [-Math.cos(phi) * Math.cos(theta), Math.sin(theta), Math.sin(phi) * Math.cos(theta)],
    };
  }

  project(lon: number, lat: number): { x: number; y: number; visible: boolean } {
    const flat = this.flat;
    if (flat) {
      const perPx = this.kmPerPx / this.radiusKm;
      const x = this.width / 2 + (wrapLon(lon - this.lon) * DEG * flat.kx) / perPx;
      const y = this.height / 2 - (flat.yOf(lat * DEG) - flat.yOf(this.lat * DEG)) / perPx;
      return { x, y, visible: x >= 0 && x <= this.width && y >= 0 && y <= this.height };
    }
    const { eye, right, up } = this.basis();
    const p = lonLatToVec(lon, lat);
    const d = this.cameraDistance;
    const facing = dot(p, eye);
    const scale = this.height / 2 / (TAN_HALF_FOV * (d - facing));
    return { x: this.width / 2 + dot(p, right) * scale, y: this.height / 2 - dot(p, up) * scale, visible: facing > 1 / d };
  }

  /** The place under a pixel, or null when it shows the sky. */
  unproject(px: number, py: number): [number, number] | null {
    const flat = this.flat;
    if (flat) {
      const perPx = this.kmPerPx / this.radiusKm;
      const y = flat.yOf(this.lat * DEG) + (this.height / 2 - py) * perPx;
      if (Math.abs(y) > flat.yMax) return null;
      return [wrapLon(this.lon + ((px - this.width / 2) * perPx) / flat.kx / DEG), flat.latOf(y) / DEG];
    }
    const { eye, right, up } = this.basis();
    const d = this.cameraDistance;
    const a = ((px - this.width / 2) / (this.height / 2)) * TAN_HALF_FOV;
    const b = ((this.height / 2 - py) / (this.height / 2)) * TAN_HALF_FOV;
    // Ray from the camera at eye * d along (-eye + right * a + up * b).
    const len2 = 1 + a * a + b * b;
    const disc = d * d - len2 * (d * d - 1);
    if (disc < 0) return null;
    const t = (d - Math.sqrt(disc)) / len2;
    const p = [0, 1, 2].map((i) => eye[i] * (d - t) + (right[i] * a + up[i] * b) * t);
    return vecToLonLat(p[0], p[1], p[2]);
  }

  /** Turns the world so that a place sits under a pixel. */
  moveTo(place: [number, number], px: number, py: number): void {
    for (let i = 0; i < 4; i++) {
      const now = this.unproject(px, py);
      if (!now) return;
      const dLon = wrapLon(place[0] - now[0]);
      const dLat = place[1] - now[1];
      if (Math.abs(dLon) + Math.abs(dLat) < 1e-5) return;
      this.lon += dLon;
      this.lat += dLat;
      this.clamp();
    }
  }

  /** Moves the view by a number of pixels, for places where moveTo is unsteady (near the poles). */
  pan(dx: number, dy: number): void {
    const degrees = this.kmPerPx / this.radiusKm / DEG;
    const flat = this.flat;
    if (flat) {
      this.lon -= (dx * degrees) / flat.kx;
      this.lat = flat.latOf(Math.max(-flat.yMax, Math.min(flat.yMax, flat.yOf(this.lat * DEG) + dy * degrees * DEG))) / DEG;
    } else {
      this.lon -= (dx * degrees) / Math.max(0.2, Math.cos(this.lat * DEG));
      this.lat += dy * degrees;
    }
    this.clamp();
  }

  /** True ground distance per pixel, sideways, in the middle of the view. */
  get groundKmPerPx(): number {
    return this.flat ? (this.kmPerPx * Math.cos(this.lat * DEG)) / this.flat.kx : this.kmPerPx;
  }
}
