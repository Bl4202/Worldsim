export const formatLat = (lat: number): string => `${Math.abs(lat).toFixed(1)}° ${lat >= 0 ? 'N' : 'S'}`;
export const formatLon = (lon: number): string => `${Math.abs(lon).toFixed(1)}° ${lon >= 0 ? 'E' : 'W'}`;

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const formatNumber = (n: number): string => whole.format(n);

/** Three digits that matter, such as 1.24, 12.4 or 124. */
const threeDigits = (n: number): string => (n < 9.995 ? n.toFixed(2) : n < 99.95 ? n.toFixed(1) : formatNumber(n));

export function formatArea(km2: number): string {
  return km2 >= 1e6 ? `${(km2 / 1e6).toFixed(1)} million km²` : `${formatNumber(km2)} km²`;
}

export function formatPeople(n: number): string {
  if (n >= 1e9) return `${threeDigits(n / 1e9)} billion`;
  if (n >= 1e6) return `${threeDigits(n / 1e6)} million`;
  return formatNumber(n >= 1e4 ? Math.round(n / 1e3) * 1e3 : Math.round(n / 100) * 100);
}

/** For columns of numbers: 1.24 M, 845 k. */
export function formatShort(n: number): string {
  if (n >= 1e9) return `${threeDigits(n / 1e9)} bn`;
  if (n >= 1e6) return `${threeDigits(n / 1e6)} M`;
  return n >= 1e3 ? `${formatNumber(n / 1e3)} k` : formatNumber(n);
}

export function ordinal(n: number): string {
  const ending = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${formatNumber(n)}${ending}`;
}

export const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const formatMeters = (km: number): string => `${formatNumber(km * 1000)} m`.replace('-', '−');

export function formatSize(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const compass = (east: number, north: number): string =>
  POINTS[((Math.round(Math.atan2(east, north) / (Math.PI / 4)) % 8) + 8) % 8];
