export const formatLat = (lat: number): string => `${Math.abs(lat).toFixed(1)}° ${lat >= 0 ? 'N' : 'S'}`;
export const formatLon = (lon: number): string => `${Math.abs(lon).toFixed(1)}° ${lon >= 0 ? 'E' : 'W'}`;

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const formatNumber = (n: number): string => whole.format(n);

export function formatArea(km2: number): string {
  return km2 >= 1e6 ? `${(km2 / 1e6).toFixed(1)} million km²` : `${formatNumber(km2)} km²`;
}

export const formatMeters = (km: number): string => `${formatNumber(km * 1000)} m`.replace('-', '−');

export function formatSize(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const compass = (east: number, north: number): string =>
  POINTS[((Math.round(Math.atan2(east, north) / (Math.PI / 4)) % 8) + 8) % 8];
