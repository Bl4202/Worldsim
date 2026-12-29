import type { CityInfo, GameWorld } from '../mapbuild/gameWorld.ts';
import { NONE } from '../mapbuild/grid.ts';
import { LINK } from '../mapbuild/links.ts';
import { DEG } from '../shared/geo.ts';

export interface SimStatePlace {
  provinces: number[];
  /** The province with its largest city. Whoever holds it runs the state. */
  key: number;
  /** States that touch it by land or a strait, and states a short sail away. */
  neighbors: number[];
  overseas: number[];
  /** Victory points of its cities. */
  points: number;
  coastal: boolean;
}

/** What never changes during a game, laid out for speed. */
export interface SimMap {
  land: number;
  /** First province after the last sea zone. */
  waterEnd: number;
  radiusKm: number;
  /** The neighbours of p are neighbor[first[p]] up to neighbor[first[p + 1] - 1]. */
  first: Uint32Array;
  neighbor: Uint16Array;
  kind: Uint8Array;
  /** km between the middles of two neighbours. */
  km: Float32Array;
  terrain: Uint8Array;
  stateOf: Uint16Array;
  coastal: Uint8Array;
  areaKm2: Float32Array;
  /** Direction from the middle of the planet to every province: x, y, z. */
  vec: Float32Array;
  /** Victory points of every land province. */
  points: Uint16Array;
  states: SimStatePlace[];
  cityProvince: Uint16Array;
}

/** How many sea zones armies and rivalries reach across. */
const SEA_REACH = 3;

export function buildSimMap(world: Pick<GameWorld, 'provinces' | 'states'> & { cities: Pick<CityInfo, 'province'>[] }, victoryPoints: ArrayLike<number>): SimMap {
  const { provinces, states, cities } = world;
  const { land, sea, links, center, areaKm2 } = provinces;
  const waterEnd = land + sea;
  let area = 0;
  for (const a of areaKm2) area += a;
  const radiusKm = Math.sqrt(area / (4 * Math.PI));

  const vec = new Float32Array((center.length / 2) * 3);
  for (let p = 0; p < center.length / 2; p++) {
    const [lon, lat] = [center[p * 2] * DEG, center[p * 2 + 1] * DEG];
    vec[p * 3] = Math.cos(lat) * Math.cos(lon);
    vec[p * 3 + 1] = Math.sin(lat);
    vec[p * 3 + 2] = Math.cos(lat) * Math.sin(lon);
  }
  const km = new Float32Array(links.neighbor.length);
  for (let p = 0; p < waterEnd; p++) {
    for (let n = links.first[p]; n < links.first[p + 1]; n++) km[n] = Math.max(15, distanceKm(vec, radiusKm, p, links.neighbor[n]));
  }

  const points = new Uint16Array(land);
  cities.forEach((c, i) => (points[c.province] += victoryPoints[i]));
  const zonesOf = states.map((s) => {
    const zones = new Set<number>();
    for (const p of s.provinces) {
      for (let n = links.first[p]; n < links.first[p + 1]; n++) if (links.kind[n] === LINK.coast) zones.add(links.neighbor[n]);
    }
    return zones;
  });
  const shores = new Map<number, number[]>();
  zonesOf.forEach((zones, s) => zones.forEach((z) => shores.set(z, [...(shores.get(z) ?? []), s])));

  const places = states.map((s, i): SimStatePlace => {
    const neighbors = new Set<number>();
    for (const p of s.provinces) {
      for (let n = links.first[p]; n < links.first[p + 1]; n++) if (links.kind[n] <= LINK.strait) neighbors.add(provinces.state[links.neighbor[n]]);
    }
    neighbors.delete(i);
    const reached = new Set(zonesOf[i]);
    let edge = [...reached];
    for (let step = 1; step < SEA_REACH; step++) {
      const next: number[] = [];
      for (const z of edge) {
        for (let n = links.first[z]; n < links.first[z + 1]; n++) {
          if (links.kind[n] !== LINK.sea || reached.has(links.neighbor[n])) continue;
          reached.add(links.neighbor[n]);
          next.push(links.neighbor[n]);
        }
      }
      edge = next;
    }
    const overseas = new Set([...reached].flatMap((z) => shores.get(z) ?? []));
    overseas.delete(i);
    neighbors.forEach((n) => overseas.delete(n));
    let total = 0;
    for (const p of s.provinces) total += points[p];
    const best = s.provinces.reduce((a, b) => (points[b] > points[a] ? b : a));
    const byNumber = (a: number, b: number) => a - b;
    return {
      provinces: s.provinces, key: best, points: total, coastal: zonesOf[i].size > 0,
      neighbors: [...neighbors].filter((n) => n !== NONE).sort(byNumber), overseas: [...overseas].sort(byNumber),
    };
  });
  return {
    land, waterEnd, radiusKm, first: links.first, neighbor: links.neighbor, kind: links.kind, km, terrain: provinces.terrain,
    stateOf: provinces.state, coastal: provinces.coastal, areaKm2, vec, points, states: places,
    cityProvince: Uint16Array.from(cities, (c) => c.province),
  };
}

/** Straight line through the planet between two provinces, as part of its radius. Good for finding the nearest. */
export function chord(vec: Float32Array, a: number, b: number): number {
  const dx = vec[a * 3] - vec[b * 3];
  const dy = vec[a * 3 + 1] - vec[b * 3 + 1];
  const dz = vec[a * 3 + 2] - vec[b * 3 + 2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** km between the middles of two provinces. */
export const distanceKm = (vec: Float32Array, radiusKm: number, a: number, b: number): number => 2 * radiusKm * Math.asin(Math.min(1, chord(vec, a, b) / 2));
