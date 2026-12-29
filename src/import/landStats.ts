import { latOfRow, lonLatToVec, lonOfColumn, rowAreasKm2, vecToLonLat } from '../shared/geo.ts';

export interface Landmass {
  areaKm2: number;
  /** Middle of the land, in degrees. */
  lon: number;
  lat: number;
}

export interface LandStats {
  minKm: number;
  maxKm: number;
  /** Where the highest and lowest points are, in degrees. */
  highest: [number, number];
  deepest: [number, number];
  landKm2: number;
  landShare: number;
  /** Every connected piece of land, largest first. */
  landmasses: Landmass[];
}

export function landStats(heightKm: Float32Array, width: number, height: number, radiusKm: number): LandStats {
  const n = width * height;
  const area = rowAreasKm2(width, height, radiusKm);
  let lowest = 0;
  let top = 0;
  for (let i = 0; i < n; i++) {
    if (heightKm[i] < heightKm[lowest]) lowest = i;
    if (heightKm[i] > heightKm[top]) top = i;
  }
  const place = (i: number): [number, number] => [lonOfColumn(i % width, width), latOfRow(Math.floor(i / width), height)];

  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  const landmasses: Landmass[] = [];
  for (let s = 0; s < n; s++) {
    if (seen[s] || heightKm[s] <= 0) continue;
    let size = 0;
    stack[size++] = s;
    seen[s] = 1;
    let areaKm2 = 0;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    while (size > 0) {
      const i = stack[--size];
      const y = (i / width) | 0;
      const x = i - y * width;
      areaKm2 += area[y];
      const [px, py, pz] = lonLatToVec(lonOfColumn(x, width), latOfRow(y, height));
      sx += px * area[y];
      sy += py * area[y];
      sz += pz * area[y];
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const j = ny * width + ((x + dx + width) % width);
          if (!seen[j] && heightKm[j] > 0) {
            seen[j] = 1;
            stack[size++] = j;
          }
        }
      }
    }
    const length = Math.hypot(sx, sy, sz) || 1;
    const [lon, lat] = vecToLonLat(sx / length, sy / length, sz / length);
    landmasses.push({ areaKm2, lon, lat });
  }
  landmasses.sort((a, b) => b.areaKm2 - a.areaKm2);
  const landKm2 = landmasses.reduce((sum, l) => sum + l.areaKm2, 0);
  const total = area.reduce((sum, a) => sum + a, 0) * width;
  return {
    minKm: heightKm[lowest],
    maxKm: heightKm[top],
    highest: place(top),
    deepest: place(lowest),
    landKm2,
    landShare: landKm2 / total,
    landmasses,
  };
}
