/** What every state thinks of its ruler. Each has its own mood, made of nationwide and local causes. */
import { SYMPATHY } from '../../content/ideologies.ts';
import { noise3 } from '../../shared/noise.ts';
import { NONE } from '../../mapbuild/grid.ts';
import { distanceKm } from '../map.ts';
import type { Nation, Sim } from '../world.ts';

/** Local causes of discontent, the flags of a state's grievances. */
export const GRIEVANCES = [
  'the capital is far away', 'cut off from the capital', 'a restless region', 'the country is too large', 'war damage',
  'enemy soldiers next door', 'too many called up', 'poor roads', 'an unstable government', 'weariness of war', 'foreign rule',
  'a lost war', 'hard times', 'paying reparations', 'a war that is going badly',
] as const;
const [FAR, CUT_OFF, RESTLESS, SPRAWL, DAMAGE, FRONT, DRAFT, ROADS, UNSTABLE, WEARY, FOREIGN, LOST_WAR, HARD_TIMES, PAYING, LOSING] = GRIEVANCES.map((_, i) => 1 << i);

/** How small a loss of loyalty is not worth naming. */
const WORTH_NAMING = 0.05;
/** Size of the regions that share a temper, as waves of noise around the planet. */
const REGIONS = 5;

/** The part of its land that a nation at war has lost to the enemy. */
const overrun = (sim: Sim, n: Nation): number => (sim.fighting(n.id) && sim.totals.points[n.id] > 0 ? sim.totals.lost[n.id] / sim.totals.points[n.id] : 0);

/** What has happened to a nation that could turn people against its government, in words, or an empty string when nothing has. */
export function cause(sim: Sim, n: Nation): string {
  if (n.defeat > 0.15) return 'after the lost war';
  if (overrun(sim, n) > 0.1) return 'as the war goes badly';
  if (n.exhaustion > 0.12) return 'as the war drags on';
  if (n.slump > 0) return 'in hard times';
  if (sim.treaty('reparations', n.id)) return 'under the burden of reparations';
  if (sim.fighting(n.id)) return 'while the nation is at war';
  if (n.stability < 0.35) return 'against a weak government';
  return '';
}

export interface Moods {
  /** Per state: the loyalty it is drifting towards. */
  goal: Float32Array<ArrayBuffer>;
  /** Per state: what it holds against its ruler, as flags into GRIEVANCES. */
  why: Uint16Array<ArrayBuffer>;
}

export function moods(sim: Sim): Moods {
  const { state, map } = sim;
  const goal = new Float32Array(state.owner.length);
  const why = new Uint16Array(state.owner.length);

  /** Per owner: the states that can be reached from its capital without leaving the country. */
  const joined = new Map<number, Set<number>>();
  const roads = new Map<number, number>();
  const connected = (owner: number, capital: number) => {
    let seen = joined.get(owner);
    if (!seen) {
      seen = new Set(capital >= 0 ? [capital] : []);
      for (const s of seen) for (const t of map.states[s].neighbors) if (state.owner[t] === owner) seen.add(t);
      joined.set(owner, seen);
    }
    return seen;
  };
  const usualRoads = (owner: number) => {
    let mean = roads.get(owner);
    if (mean === undefined) {
      const own = sim.statesOf[owner];
      roads.set(owner, (mean = own.reduce((sum, s) => sum + state.infrastructure[s], 0) / Math.max(1, own.length)));
    }
    return mean;
  };

  for (let s = 0; s < state.owner.length; s++) {
    const owner = state.owner[s];
    if (owner === NONE) continue;
    const n = sim.nation(owner);
    const capital = sim.capitalState(n);
    const foreign = state.home[s] !== owner;
    const years = (state.day - state.taken[s]) / state.yearLength;
    // Left alone, people put up with their government. It takes something that happens to turn them against it.
    let mood = foreign
      ? 0.24 + 0.35 * n.stability + 0.018 * years + 0.06 * (SYMPATHY[n.ideology][0] < 0 ? -1 : 1)
      : 0.55 + 0.45 * n.stability;
    let flags = foreign ? FOREIGN : 0;
    const lose = (amount: number, flag: number) => {
      mood -= amount;
      if (amount >= WORTH_NAMING) flags |= flag;
    };
    if (n.stability < 0.45) flags |= UNSTABLE;
    lose(0.4 * n.exhaustion, WEARY);
    lose(0.35 * n.defeat, LOST_WAR);
    lose(0.3 * overrun(sim, n), LOSING);
    if (n.slump > 0) lose(0.16, HARD_TIMES);
    if (sim.treaty('reparations', owner)) lose(0.07, PAYING);

    const place = map.states[s];
    const near = place.neighbors;
    if (s === capital) mood += 0.3;
    else if (capital >= 0) {
      if (near.includes(capital)) mood += 0.1;
      const away = distanceKm(map.vec, map.radiusKm, place.key, map.states[capital].key) / map.radiusKm;
      lose(0.11 * Math.max(0, Math.min(1, (away - 0.08) / 0.4)), FAR);
      if (!connected(owner, capital).has(s)) lose(0.08, CUT_OFF);
    }
    // Neighbouring states share a temper that stays with the land, whoever rules it.
    const [x, y, z] = [0, 1, 2].map((i) => map.vec[place.key * 3 + i] * REGIONS);
    const temper = noise3(x, y, z, 41);
    if (s !== capital) {
      if (temper > 0) lose(0.18 * temper, RESTLESS);
      else mood -= 0.1 * temper;
      lose(Math.min(0.07, Math.max(0, sim.statesOf[owner].length - 6) * 0.005), SPRAWL);
    }
    lose(0.4 * state.damage[s], DAMAGE);
    if (near.some((t) => state.owner[t] !== NONE && sim.atWar(owner, state.owner[t]))) lose(0.08, FRONT);
    lose(0.05 * Math.max(0, n.conscription - 1), DRAFT);
    const road = 0.04 * (state.infrastructure[s] - usualRoads(owner));
    if (road < 0) lose(Math.min(0.08, -road), ROADS);
    else mood += Math.min(0.08, road);

    goal[s] = Math.max(0, Math.min(1, mood));
    why[s] = flags;
  }
  return { goal, why };
}
