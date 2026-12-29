/**
 * Geometry shared by every module. Grids are equirectangular, row 0 at the SOUTH pole.
 * Unit vectors follow TWC: (-cos(phi) sin(theta), -cos(theta), sin(phi) sin(theta)),
 * so +y is the north pole.
 */
export const DEG = Math.PI / 180;

export const lonOfColumn = (x: number, width: number): number => ((x + 0.5) / width) * 360 - 180;
export const latOfRow = (y: number, height: number): number => ((y + 0.5) / height) * 180 - 90;

export function columnOfLon(lon: number, width: number): number {
  const u = (((lon + 180) / 360) % 1 + 1) % 1;
  return Math.min(width - 1, Math.floor(u * width));
}

export function rowOfLat(lat: number, height: number): number {
  return Math.max(0, Math.min(height - 1, Math.floor(((lat + 90) / 180) * height)));
}

export function lonLatToVec(lon: number, lat: number): [number, number, number] {
  const phi = (lon + 180) * DEG;
  const theta = (lat + 90) * DEG;
  const s = Math.sin(theta);
  return [-Math.cos(phi) * s, -Math.cos(theta), Math.sin(phi) * s];
}

export function vecToLonLat(x: number, y: number, z: number): [number, number] {
  const lat = Math.acos(Math.max(-1, Math.min(1, -y))) / DEG - 90;
  let phi = Math.atan2(z, -x) / DEG;
  if (phi < 0) phi += 360;
  return [phi - 180, lat];
}

/** Great-circle distance between two points, in units of the sphere's radius. */
export function angleBetween(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const a =
    Math.sin(((lat2 - lat1) * DEG) / 2) ** 2 +
    Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(((lon2 - lon1) * DEG) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Area of one grid cell in km2, per row. */
export function rowAreasKm2(width: number, height: number, radiusKm: number): Float64Array {
  const areas = new Float64Array(height);
  const cell = (2 * Math.PI * Math.PI * radiusKm * radiusKm) / (width * height);
  for (let y = 0; y < height; y++) areas[y] = Math.sin(((y + 0.5) / height) * Math.PI) * cell;
  return areas;
}
