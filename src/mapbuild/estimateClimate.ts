import { DEG, latOfRow, lonLatToVec, lonOfColumn } from '../shared/geo.ts';
import { fbm3 } from '../shared/noise.ts';

/** A rough climate for worlds saved before TWC's Climate step was run. */
export interface ClimateEstimate {
  /** The rain grid is `step` times coarser than the height grid. */
  step: number;
  width: number;
  height: number;
  rainMm: Float32Array;
}

/** Mean yearly temperature at sea level, in °C. */
export function seaLevelTemp(lat: number, average: number): number {
  return average + 12 - 48 * (Math.abs(lat) / 90) ** 1.9;
}

export const LAPSE_PER_KM = 6;

/**
 * Carries moisture along each row with the prevailing wind: easterlies in the tropics and near the
 * poles, westerlies in between. Seas add moisture, land and rising ground rain it out, which gives
 * wet windward coasts, dry interiors and rain shadows.
 */
export function estimateClimate(heightKm: Float32Array, fullWidth: number, fullHeight: number, wetness: number): ClimateEstimate {
  const step = Math.max(1, Math.round(fullWidth / 1024));
  const width = fullWidth / step;
  const height = fullHeight / step;
  const relief = new Float32Array(width * height);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      relief[i] = heightKm[(y * step + (step >> 1)) * fullWidth + x * step + (step >> 1)];
    }
  }

  const rain = new Float32Array(width * height);
  const sweep = new Float32Array(width);
  for (let y = 0; y < height; y++) {
    const lat = Math.abs(latOfRow(y, height));
    const cos = Math.max(0.1, Math.cos(lat * DEG)) * (1024 / width);
    const easterly = 1 - smooth(24, 36, lat) + smooth(60, 70, lat);
    const belt = 0.22 + 1.5 * Math.exp(-((lat / 13) ** 2)) + 0.8 * Math.exp(-(((lat - 50) / 16) ** 2));
    for (const dir of [-1, 1]) {
      const weight = dir < 0 ? easterly : 1 - easterly;
      if (weight <= 0) continue;
      let moisture = 0.6;
      let before = 0;
      for (let k = 0; k < width * 2; k++) {
        const x = (((dir * k) % width) + width) % width;
        const h = Math.max(0, relief[y * width + x]);
        if (relief[y * width + x] <= 0) {
          moisture += (1 - moisture) * 0.09 * cos;
          sweep[x] = moisture * 0.55;
        } else {
          const fallen = Math.min(0.6, 0.022 * cos + 0.3 * Math.max(0, h - before)) * moisture;
          moisture -= fallen * 0.85;
          sweep[x] = moisture * 0.7 + Math.min(1.2, fallen * 6);
        }
        before = h;
      }
      for (let x = 0; x < width; x++) rain[y * width + x] += weight * belt * sweep[x];
    }
  }

  const blurred = blur(blur(rain, width, height, 3), width, height, 3);
  for (let y = 0, i = 0; y < height; y++) {
    const lat = latOfRow(y, height);
    for (let x = 0; x < width; x++, i++) {
      const [px, py, pz] = lonLatToVec(lonOfColumn(x, width), lat);
      blurred[i] *= 1650 * wetness * (1 + 0.45 * fbm3(px * 5, py * 5, pz * 5, 4, 91));
    }
  }
  return { step, width, height, rainMm: blurred };
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function blur(src: Float32Array, width: number, height: number, r: number): Float32Array {
  const mid = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const size = 2 * r + 1;
  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[y * width + ((k + width) % width)];
    for (let x = 0; x < width; x++) {
      mid[y * width + x] = sum / size;
      sum += src[y * width + ((x + r + 1) % width)] - src[y * width + ((x - r + width) % width)];
    }
  }
  const row = (y: number) => Math.max(0, Math.min(height - 1, y)) * width;
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += mid[row(k) + x];
    for (let y = 0; y < height; y++) {
      out[y * width + x] = sum / size;
      sum += mid[row(y + r + 1) + x] - mid[row(y - r) + x];
    }
  }
  return out;
}

/** Reads the coarse rain grid smoothly at a full-size grid position. */
export function rainAt(c: ClimateEstimate, x: number, y: number): number {
  const fx = (x + 0.5) / c.step - 0.5;
  const fy = Math.max(0, Math.min(c.height - 1, (y + 0.5) / c.step - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const u = fx - x0;
  const v = fy - y0;
  const xa = (x0 + c.width) % c.width;
  const xb = (x0 + 1) % c.width;
  const ra = y0 * c.width;
  const rb = Math.min(c.height - 1, y0 + 1) * c.width;
  const a = c.rainMm;
  return (a[ra + xa] * (1 - u) + a[ra + xb] * u) * (1 - v) + (a[rb + xa] * (1 - u) + a[rb + xb] * u) * v;
}
