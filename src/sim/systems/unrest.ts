import { DIVISIONS, INFANTRY, MILITIA } from '../../content/forces.ts';
import { IDEOLOGY_INFO } from '../../content/ideologies.ts';
import { freshColor } from '../../mapbuild/nationColors.ts';
import { distanceKm } from '../map.ts';
import { type Nation, NONE, type Sim } from '../world.ts';
import { agree, release } from './diplomacy.ts';
import { muster } from './economy.ts';
import { cause, moods } from './loyalty.ts';
import { leaveWars, tidy } from './peace.ts';
import { startingSupport } from './politics.ts';
import { declareWar } from './war.ts';

/** Years until people feel at home in a nation that took their land. */
const NEW_HOME_YEARS = 28;
/** Years after a conquest in which the people keep their heads down, however much they mind. */
const SETTLE_YEARS = 3;
/** What rebels can put up next to the army they rise against, in a civil war and for freedom; and a government next to the rebels. */
const [CIVIL_ARMY, FREEDOM_ARMY] = [1.1, 0.32];
/** How large an army loyal people give a government next to the rebels, in a civil war and against a rising. */
const [LOYAL_ARMY, LOYAL_IN_RISING] = [0.75, 0.95];
/** The part of the people that can take up arms at once. */
const RISING = 0.05;

/** Adds a nation to the world and gives it its land. */
function found(sim: Sim, name: string, government: string, ideology: number, states: number[], from: Nation, rebelOf: number): Nation {
  const { state, rng, world } = sim;
  const inside = new Set(states);
  const cities = states.flatMap((s) => world.states[s].cities);
  const near = new Set(states.flatMap((s) => sim.map.states[s].neighbors).filter((s) => !inside.has(s)).map((s) => state.owner[s]).filter((n) => n !== NONE));
  near.add(from.id);
  const { support } = startingSupport(rng, government);
  support[ideology] = 0.6 + Math.max(0, ...support);
  const total = support.reduce((a, b) => a + b, 0);
  const capital = cities.length > 0 ? cities.reduce((a, b) => (sim.points(b) > sim.points(a) ? b : a)) : -1;
  const n: Nation = {
    id: state.nations.length, name, government, alive: true, founded: state.day, ideology, support: support.map((v) => v / total),
    color: freshColor(state.nations.filter((o) => o.alive).map((o) => o.color), [...near].map((o) => sim.nation(o).color)),
    capital, homeCapital: capital, seat: -1,
    leader: sim.people.leader(rng, states[0], state.day, state.yearLength),
    election: ideology === 0 ? state.day + 4 * state.yearLength : 0,
    stability: 0.6, warSupport: 0.7, power: 100, conscription: 2, economy: 2, fallen: 0, deaths: 0, stock: [0, 0, 0, 0], lines: [0.8, 0.2, 0, 0],
    training: [], projects: [], tech: from.tech - 0.5, fleet: 0, overlord: NONE, autonomy: 0, faction: -1, beaten: false, exhaustion: 0, menace: 0, defeat: 0, slump: 0,
    plot: null, landing: null, rebelOf,
  };
  sim.welcome(n);
  return n;
}

/** Hands land to a nation together with whoever stands on it. */
function secede(sim: Sim, n: Nation, states: number[]): void {
  const { state, map } = sim;
  for (const s of states) {
    const before = state.owner[s];
    sim.setOwner(s, n.id);
    state.loyalty[s] = 0.8;
    for (const p of map.states[s].provinces) if (state.controller[p] === before || !sim.nation(state.controller[p])?.alive) sim.setController(p, n.id);
  }
}

/** What an army is worth in a fight. */
const worth = (sim: Sim, nation: number): number => sim.army(nation).reduce((sum, d) => sum + DIVISIONS[d.kind].worth * d.strength, 0);

/** People take up arms, every other division of trained soldiers, until their army is worth `goal` or nobody is left. */
function rise(sim: Sim, n: Nation, states: number[], goal: number): void {
  const places = states.map((s) => sim.map.states[s].key).filter((p) => sim.state.controller[p] === n.id);
  if (places.length === 0) return;
  let people = states.reduce((sum, s) => sum + sim.state.population[s], 0) * RISING;
  let now = worth(sim, n.id);
  for (let i = 0; i < 40 && now < goal; i++) {
    const kind = i % 2 === 0 ? INFANTRY : MILITIA;
    people -= DIVISIONS[kind].men;
    if (people < 0 && i > 1) break;
    now += 0.9 * DIVISIONS[kind].worth;
    sim.addDivision(n.id, kind, places[i % places.length], 0.9, 0.1);
    n.stock[0] += 900;
    n.stock[1] += 30;
  }
}

/** The nation breaks in two. Returns false when it cannot be split. */
export function civilWar(sim: Sim, n: Nation, rival: number): boolean {
  const { state, map, rng } = sim;
  const own = sim.statesOf[n.id];
  const capital = sim.capitalState(n);
  // The rebels hold a region around a city far from the capital.
  const seeds = own.filter((s) => s !== capital && map.states[s].points > 0);
  if (seeds.length === 0) return false;
  const start = seeds.reduce((a, b) => (map.states[b].points * rng.range(0.6, 1.4) > map.states[a].points ? b : a));
  const goal = Math.max(1, Math.round(own.length * Math.min(0.55, n.support[rival] + 0.1)));
  const region = [start];
  const seen = new Set([start, capital]);
  for (const s of region) {
    if (region.length >= goal) break;
    for (const t of map.states[s].neighbors) {
      if (region.length < goal && !seen.has(t) && state.owner[t] === n.id) region.push(t);
      seen.add(t);
    }
  }
  const { adjective, government } = IDEOLOGY_INFO[rival];
  const rebels = found(sim, `${adjective} ${n.name}`, government, rival, region, n, n.id);
  secede(sim, rebels, region);
  // Part of the army changes sides, wherever it stands.
  const army = sim.army(n.id);
  const share = region.length / own.length;
  for (const d of army) {
    const inside = d.province < map.land && state.controller[d.province] === rebels.id;
    if (inside ? !rng.chance(0.75) : !rng.chance(share * 0.6)) continue;
    sim.leaveBattle(d);
    d.path = [];
    d.arrives = 0;
    d.retreating = false;
    d.nation = rebels.id;
    if (!inside) sim.place(d, map.states[region[rng.int(region.length)]].key);
  }
  for (const d of army) {
    if (d.nation !== n.id || d.province >= map.land || state.controller[d.province] !== rebels.id) continue;
    const home = muster(sim, n);
    if (home === NONE) sim.removeDivision(d);
    else sim.place(d, home);
  }
  n.stock.forEach((v, k) => {
    rebels.stock[k] += v * share;
    n.stock[k] -= v * share;
  });
  rise(sim, rebels, region, Math.max(1, CIVIL_ARMY * worth(sim, n.id)));
  // Loyal people stand by a government whose army has melted away.
  rise(sim, n, sim.statesOf[n.id], LOYAL_ARMY * worth(sim, rebels.id));
  n.stability = Math.min(0.55, n.stability + 0.25);
  n.support[rival] *= 0.4;
  const total = n.support.reduce((a, b) => a + b, 0);
  n.support = n.support.map((v) => v / total);
  declareWar(sim, rebels.id, n.id, { kind: 'civil', by: rebels.id, target: n.id, states: [], why: cause(sim, n) || undefined });
  tidy(sim);
  return true;
}

/** A nation that was wiped out returns on some of its old land. */
export function revive(sim: Sim, id: number, states: number[], ideology: number): Nation {
  const { state, rng } = sim;
  const n = sim.nation(id);
  const from = sim.nation(state.owner[states[0]]);
  Object.assign(n, {
    alive: true, founded: state.day, ideology, stability: 0.6, warSupport: 0.6, power: 100, conscription: 1, economy: 1, fallen: 0, stock: [0, 0, 0, 0], training: [], projects: [],
    tech: from.tech - 0.5, fleet: 0, overlord: NONE, autonomy: 0, faction: -1, beaten: false, exhaustion: 0, menace: 0, defeat: 0, slump: 0, plot: null, landing: null,
    leader: sim.people.leader(rng, states[0], state.day, state.yearLength), election: ideology === 0 ? state.day + 4 * state.yearLength : 0,
  } satisfies Partial<Nation>);
  n.support[ideology] = Math.max(0.45, n.support[ideology]);
  const total = n.support.reduce((a, b) => a + b, 0);
  n.support = n.support.map((v) => v / total);
  const cities = states.flatMap((s) => sim.world.states[s].cities);
  if (cities.includes(n.homeCapital)) n.capital = n.homeCapital;
  else if (!cities.includes(n.capital)) n.capital = cities.length > 0 ? cities.reduce((a, b) => (sim.points(b) > sim.points(a) ? b : a)) : -1;
  n.seat = -1;
  sim.refresh();
  secede(sim, n, states);
  rise(sim, n, states, 1);
  sim.count();
  return n;
}

/** Once a month: how content people are, and what they do about it. */
export function unrestMonth(sim: Sim, days: number): void {
  const { state, map, rng } = sim;
  const angry = new Map<number, number[]>();
  const { goal } = moods(sim);
  for (let s = 0; s < state.owner.length; s++) {
    const owner = state.owner[s];
    if (owner === NONE) continue;
    const foreign = state.home[s] !== owner;
    const years = (state.day - state.taken[s]) / state.yearLength;
    state.loyalty[s] = Math.max(0, Math.min(1, state.loyalty[s] + (goal[s] - state.loyalty[s]) * 0.0016 * days));
    if (foreign && years > NEW_HOME_YEARS && state.loyalty[s] > 0.6) {
      state.home[s] = owner;
      continue;
    }
    if (foreign && years < SETTLE_YEARS) continue;
    const limit = foreign ? 0.34 : 0.4;
    if (state.loyalty[s] < limit && sim.holder(s) === owner) angry.set(owner, [...(angry.get(owner) ?? []), s]);
  }
  for (const [owner, states] of [...angry].sort((a, b) => a[0] - b[0])) {
    const n = sim.nation(owner);
    if (!n.alive) continue;
    const start = rng.pick(states);
    const foreign = state.home[start] !== owner;
    const weak = (sim.fighting(owner) ? 1.3 : 1) * (1.6 - n.stability);
    // Without something that has happened to set them off, people grumble but stay at home. Conquered peoples need less.
    const spark = cause(sim, n) !== '' ? 1 : foreign ? 0.2 : 0;
    const chance = (days / state.yearLength) * spark * (foreign ? 0.08 : 0.06) * weak * Math.min(3, 0.6 + states.length * 0.15) * (n.ideology === 1 || n.ideology === 2 ? 0.7 : 1);
    if (!rng.chance(chance)) continue;
    const { home } = state;
    // Everyone nearby who feels the same joins in.
    const region = [start];
    for (const s of region) for (const t of map.states[s].neighbors) if (!region.includes(t) && states.includes(t) && home[t] === home[start] && region.length < 9) region.push(t);
    if (region.length === sim.statesOf[owner].length || region.includes(sim.capitalState(n))) continue;
    if (!foreign && region.length > 0.4 * sim.statesOf[owner].length) region.length = Math.max(1, Math.floor(0.4 * sim.statesOf[owner].length));
    rebel(sim, n, region, foreign);
  }
}

/** A region of up to `size` states around a city far from the capital, or nothing where there is none. */
export function farCorner(sim: Sim, n: Nation, size: number): number[] {
  const { map, state } = sim;
  const capital = sim.capitalState(n);
  const seeds = sim.statesOf[n.id].filter((s) => s !== capital && map.states[s].points > 0);
  if (seeds.length === 0 || size < 1) return [];
  const km = (s: number) => distanceKm(map.vec, map.radiusKm, map.states[s].key, map.states[capital].key);
  const region = [seeds.reduce((a, b) => (km(b) > km(a) ? b : a))];
  for (const s of region) for (const t of map.states[s].neighbors) if (region.length < size && t !== capital && state.owner[t] === n.id && !region.includes(t)) region.push(t);
  return region;
}

/** Makes a region a nation of its own, named after its largest state. */
export function split(sim: Sim, n: Nation, region: number[], ideology: number): Nation {
  const { state, world } = sim;
  const place = region.reduce((a, b) => (sim.map.states[b].points > sim.map.states[a].points ? b : a));
  const fresh = found(sim, world.states[place].name, IDEOLOGY_INFO[ideology].government, ideology, region, n, NONE);
  for (const s of region) state.home[s] = fresh.id;
  secede(sim, fresh, region);
  rise(sim, fresh, region, 1);
  sim.count();
  return fresh;
}

function rebel(sim: Sim, n: Nation, region: number[], foreign: boolean): void {
  const { state, rng } = sim;
  const home = sim.nation(state.home[region[0]]);
  if (foreign && home.alive) {
    // Its old nation is still there: the land goes over to it, if that nation dares to take it.
    if (home.beaten || home.overlord === n.id || sim.fighting(home.id) || sim.pact('truce', home.id, n.id) || sim.might(home.id) < 0.5 * sim.might(n.id)) return;
    declareWar(sim, home.id, n.id, { kind: 'claim', by: home.id, target: n.id, states: region });
    return;
  }
  const ideology = rng.pick([0, 1, 2, 3].filter((i) => i !== n.ideology));
  const rebels = foreign && home.rebelOf === NONE ? revive(sim, home.id, region, ideology) : split(sim, n, region, ideology);
  rise(sim, rebels, region, Math.max(1, FREEDOM_ARMY * worth(sim, n.id)));
  // Loyal people stand by a government that has hardly any army left, so that it can at least fight for the land.
  rise(sim, n, sim.statesOf[n.id], LOYAL_IN_RISING * worth(sim, rebels.id));
  // Soldiers of the old nation who stand there have to leave.
  for (const d of sim.army(n.id)) {
    if (d.province >= sim.map.land || state.controller[d.province] !== rebels.id) continue;
    sim.leaveBattle(d);
    d.path = [];
    d.arrives = 0;
    d.retreating = false;
    const back = muster(sim, n);
    if (back === NONE) sim.removeDivision(d);
    else sim.place(d, back);
  }
  declareWar(sim, rebels.id, n.id, { kind: 'free', by: rebels.id, target: n.id, states: region, why: cause(sim, n) || undefined });
  tidy(sim);
}

/** Once a month: subjects grow more independent, above all under a weak overlord. */
export function subjects(sim: Sim, days: number): void {
  const { state, rng } = sim;
  for (const n of [...sim.living()]) {
    if (n.overlord === NONE) continue;
    const lord = sim.nation(n.overlord);
    if (!lord.alive) {
      release(sim, n.id, `${n.name} is free again.`);
      continue;
    }
    const years = days / state.yearLength;
    const strength = (sim.might(n.id) + 1) / (sim.might(lord.id) + 1);
    n.autonomy += years * (0.025 + 0.05 * Math.min(1.5, strength) + (sim.fighting(lord.id) ? 0.03 : 0) + (lord.stability < 0.4 ? 0.04 : 0));
    if (n.autonomy >= 1) {
      release(sim, n.id, `${n.name} becomes independent of ${lord.name}.`);
      agree(sim, 'peace', n.id, lord.id, 5);
    } else if (n.autonomy > 0.35 && strength > 0.45 && !sim.fighting(n.id) && cause(sim, lord) !== '' && rng.chance(years * 0.5 * IDEOLOGY_INFO[n.ideology].ambition * (sim.fighting(lord.id) ? 3 : 1))) {
      leaveWars(sim, n.id);
      declareWar(sim, n.id, lord.id, { kind: 'free', by: n.id, target: lord.id, states: [] });
      tidy(sim);
    }
  }
}
