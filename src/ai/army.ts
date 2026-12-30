import { DIVISIONS } from '../content/forces.ts';
import { LINK } from '../mapbuild/links.ts';
import { distanceKm } from '../sim/map.ts';
import { forecast, weariness } from '../sim/systems/combat.ts';
import { seaDanger } from '../sim/systems/movement.ts';
import type { Supply } from '../sim/systems/supply.ts';
import { type Division, type Nation, NONE, type Sim } from '../sim/world.ts';
import { ambition } from './economy.ts';

/** A place on the front, and the enemy places next to it. */
interface Post {
  province: number;
  foes: number[];
}

/** Days between new orders in war, and between changes of the garrisons in peace. */
const [ORDERS_DAYS, GARRISON_DAYS] = [1, 30];
const ASSEMBLE_DAYS = 28;
/** Days between changes on a border that expects an attack; GARRISON_DAYS is a multiple of it. */
const WATCH_DAYS = 5;

/** The part of all warships that may be hostile before only a few are risked at sea, and before nobody lands on a hostile coast. */
/** Days without ground gained after which generals take bigger risks. */
const STALLED_DAYS = 45;
/** The part of the army that is massed for a push, and how worn out an enemy has to be to invite one. */
const [SPEARHEAD, INVITING] = [0.4, 0.3];
const [SAIL_RISK, LAND_RISK] = [0.8, 0.6];
/** Days between two waves of transports, and the part of the army that never leaves: usually, next to someone dangerous, and when the enemy rules the sea. */
const WAVE_DAYS = 4;
const [HOME_GUARD, STRONG_GUARD, MOST_STAY] = [0.25, 0.4, 0.65];

/** The generals of every nation give their orders. */
export function armies(sim: Sim, supply: Supply): void {
  const { state, map } = sim;
  const { day } = state;
  const active = new Uint8Array(state.nations.length);
  for (const w of state.wars) for (const m of w.members) if (!m.beaten) active[m.nation] = 1;
  const anyone = active.includes(1);
  const own: Division[][] = state.nations.map(() => []);
  const force = new Float32Array(map.waterEnd);
  for (const d of state.divisions.values()) {
    own[d.nation].push(d);
    if (!d.retreating) force[d.province] += DIVISIONS[d.kind].worth * d.strength * (0.3 + (0.7 * d.org) / DIVISIONS[d.kind].org);
  }
  const fronts: Post[][] = state.nations.map(() => []);
  if (anyone) {
    for (let p = 0; p < map.land; p++) {
      const holder = state.controller[p];
      if (holder === NONE || !active[holder]) continue;
      let foes: number[] | null = null;
      for (let n = map.first[p]; n < map.first[p + 1]; n++) {
        const q = map.neighbor[n];
        if (map.kind[n] <= LINK.strait && sim.atWar(holder, state.controller[q])) (foes ??= []).push(q);
      }
      if (foes) fronts[holder].push({ province: p, foes });
    }
  }
  for (const n of sim.living()) {
    if (own[n.id].length === 0 || n.beaten) continue;
    if (active[n.id]) {
      if ((day + n.id) % ORDERS_DAYS === 0) campaign(sim, supply, n, own[n.id], fronts, force);
    } else if ((day + n.id) % WATCH_DAYS === 0) {
      const threats = sim.threats(n.id);
      if (threats.length > 0 && entrench(sim, n, own[n.id], threats)) continue;
      if ((day + n.id) % GARRISON_DAYS === 0) garrison(sim, n, own[n.id]);
    }
  }
}

/**
 * Puts the army on the border with those who are about to attack, where it digs in. Returns false when they
 * cannot come by land.
 */
function entrench(sim: Sim, n: Nation, own: Division[], threats: number[]): boolean {
  const { map, state } = sim;
  const foes = new Set(threats);
  const posts: { province: number; weight: number }[] = [];
  for (const s of sim.statesOf[n.id]) {
    for (const p of map.states[s].provinces) {
      if (state.controller[p] !== n.id) continue;
      for (let k = map.first[p]; k < map.first[p + 1]; k++) {
        if (map.kind[k] > LINK.strait || !foes.has(state.controller[map.neighbor[k]])) continue;
        posts.push({ province: p, weight: 1 + 0.2 * map.points[p] });
        break;
      }
    }
  }
  if (posts.length === 0) return false;
  // One division stays with the government.
  const seat = sim.seatProvince(n);
  if (seat !== NONE && state.controller[seat] === n.id && !posts.some((p) => p.province === seat)) posts.push({ province: seat, weight: 0.5 });
  // The seas are still safe, so land overseas gets its share too.
  distribute(sim, n, own, posts, true);
  return true;
}

/** In peace the army guards the cities and the borders with those it does not trust. */
function garrison(sim: Sim, n: Nation, own: Division[]): void {
  const { map, state } = sim;
  const capital = sim.capitalProvince(n);
  const posts = sim.statesOf[n.id].filter((s) => sim.holder(s) === n.id).map((s) => {
    const { key, neighbors, points } = map.states[s];
    let weight = 0.4 + points * 0.12 + (key === capital ? 2 : 0) + (state.loyalty[s] < 0.4 ? 1 : 0);
    for (const t of neighbors) {
      const other = state.owner[t];
      if (other === NONE || other === n.id) continue;
      weight += n.plot?.goal.target === other ? 6 : n.faction >= 0 && sim.nation(other).faction === n.faction ? 0 : 0.7 + ambition(sim.nation(other));
    }
    return { province: key, weight };
  });
  distribute(sim, n, own.filter((d) => d.path.length === 0), posts, false);
}

/** Shares out divisions over places by weight, and sends those that are too many to where some are missing. */
function distribute(sim: Sim, n: Nation, list: Division[], posts: { province: number; weight: number }[], sea: boolean): void {
  if (posts.length === 0 || list.length === 0) return;
  const { map, queue } = sim;
  const total = posts.reduce((sum, p) => sum + p.weight, 0);
  const want = posts.map((p) => (p.weight / total) * list.length);
  const have = new Float32Array(posts.length);
  const index = new Map(posts.map((p, i) => [p.province, i]));
  const movers: Division[] = [];
  for (const d of list) {
    const i = index.get(d.path.length > 0 ? d.path[d.path.length - 1] : d.province);
    if (i !== undefined && have[i] < Math.ceil(want[i])) have[i]++;
    else movers.push(d);
  }
  for (const d of movers) {
    let best = -1;
    let most = -Infinity;
    for (let i = 0; i < posts.length; i++) {
      const missing = want[i] - have[i];
      if (missing <= 0.05) continue;
      const score = Math.min(2, missing) - distanceKm(map.vec, map.radiusKm, d.province, posts[i].province) / 900;
      if (score > most) [best, most] = [i, score];
    }
    if (best < 0) break;
    have[best]++;
    queue.push({ type: 'move', nation: n.id, units: [d.id], to: posts[best].province, sea });
  }
}

/** How much a division counts in a fight as it is now. */
const power = (d: Division) => DIVISIONS[d.kind].worth * d.strength * (0.3 + (0.7 * d.org) / DIVISIONS[d.kind].org);
const rested = (d: Division) => d.org > 0.5 * DIVISIONS[d.kind].org && d.strength > 0.3 && d.supply > 0.25;
/** Where a division is, or where it is going. */
const bound = (d: Division) => d.path.at(-1) ?? d.province;

/** What the generals of one nation know while they give their orders. */
interface Staff {
  sim: Sim;
  supply: Supply;
  n: Nation;
  force: Float32Array;
  /** Own places on the front with the enemy places next to them. */
  front: Map<number, number[]>;
  /** All its divisions, also those at sea and in battle. */
  size: number;
  /** The states that this nation went to war for. */
  aims: Set<number>;
  /** Whether no ground has been gained for a long time. */
  stalled: boolean;
}

/** The strength of the enemy next to a place, leaving one place out. */
function threat({ sim, n, force }: Staff, province: number, without = -1): number {
  const { map, state } = sim;
  let sum = 0;
  for (let k = map.first[province]; k < map.first[province + 1]; k++) {
    const q = map.neighbor[k];
    if (q !== without && map.kind[k] <= LINK.strait && sim.atWar(n.id, state.controller[q])) sum += force[q];
  }
  return sum;
}

/** The part of the land around a place that is in friendly hands. */
function surrounded({ sim, n }: Staff, province: number): number {
  const { map, state } = sim;
  let [friends, all] = [0, 0];
  for (let k = map.first[province]; k < map.first[province + 1]; k++) {
    if (map.kind[k] > LINK.strait) continue;
    all++;
    if (sim.isFriend(n.id, state.controller[map.neighbor[k]])) friends++;
  }
  return all === 0 ? 0 : friends / all;
}

function campaign(sim: Sim, supply: Supply, n: Nation, own: Division[], fronts: Post[][], force: Float32Array): void {
  const { map } = sim;
  const stalled = sim.state.wars.some((w) => w.members.some((m) => m.nation === n.id) && sim.state.day - w.moved > STALLED_DAYS);
  const staff: Staff = { sim, supply, n, force, stalled, size: own.length, front: new Map(fronts[n.id].map((p) => [p.province, p.foes])), aims: new Set(sim.state.wars.flatMap((w) => w.goals.filter((g) => g.by === n.id).flatMap((g) => g.states))) };
  const landing = land(sim, n, own, staff.front.size > 0, overseasFoes(staff), seaDanger(sim, n.id), force);
  const free = own.filter((d) => d.battle < 0 && !d.retreating && !landing.has(d.id) && d.province < map.land);
  const stopped = callOff(staff, own);
  const used = attacks(staff, free, stopped);
  defend(staff, free.filter((d) => !used.has(d.id)), fronts);
}

/** Attacks that have turned against the attacker are broken off, before they cost more. Returns who is called off. */
function callOff({ sim, n }: Staff, own: Division[]): Set<number> {
  const { state } = sim;
  const stop = own.filter((d) => {
    if (d.battle < 0 || d.retreating) return false;
    const battle = state.battles.find((b) => b.id === d.battle);
    // Those who ran into a stronger enemy on the march stop at once; a planned attack may sway a little.
    return battle !== undefined && battle.odds < (sim.now - battle.since < state.dayHours ? 0.45 : 0.5);
  });
  // Land that was empty when they set out may not be empty any more.
  const marching = new Map<number, Division[]>();
  for (const d of own) {
    if (d.battle >= 0 || d.retreating || d.path.length === 0 || d.province >= sim.map.land || !sim.atWar(n.id, state.controller[d.path[0]])) continue;
    const list = marching.get(d.path[0]);
    if (list) list.push(d);
    else marching.set(d.path[0], [d]);
  }
  for (const [q, list] of marching) {
    const defenders = sim.units[q].filter((u) => !u.retreating && sim.atWar(n.id, u.nation));
    if (defenders.length > 0 && forecast(sim, list, q, defenders) < 1.2) stop.push(...list);
  }
  if (stop.length > 0) sim.queue.push({ type: 'halt', nation: n.id, units: stop.map((d) => d.id) });
  return new Set(stop.map((d) => d.id));
}

/** Attacks where the forecast is good, and takes empty land that can be held. Returns the divisions given orders. */
function attacks(staff: Staff, free: Division[], stopped: Set<number>): Set<number> {
  const { sim, n, force, front } = staff;
  const { state, map, queue } = sim;
  const used = new Set<number>();
  /** Those ready to go, by the place they stand in, and how many stay behind in every place. */
  const ready = new Map<number, Division[]>();
  const left = new Map<number, number>();
  for (const d of free) {
    if (d.path.length > 0 && sim.atWar(n.id, state.controller[d.path[0]])) {
      used.add(d.id);
      continue;
    }
    if (d.path.length > 0 || !front.has(d.province)) continue;
    left.set(d.province, (left.get(d.province) ?? 0) + 1);
    if (rested(d)) ready.set(d.province, [...(ready.get(d.province) ?? []), d]);
  }
  const from = new Map<number, number[]>();
  for (const [p, foes] of front) for (const q of foes) from.set(q, [...(from.get(q) ?? []), p]);

  // A daring government accepts a closer fight. So does one whose front has not moved for a long time.
  const eager = (1.7 - 0.3 * Math.min(1.2, ambition(n))) * (staff.stalled ? 0.85 : 1);
  // Against a worn-out army even a modest advantage is enough to break through, so it is pressed again and again.
  const needed = (defenders: Division[]) => eager * (1 - 0.3 * Math.min(...defenders.map((d) => weariness(sim.nation(d.nation))), 1));
  const taken = new Set(free.filter((d) => used.has(d.id)).map((d) => d.path[0]));
  const targets = [...from].map(([q, sides]) => {
    const defenders = sim.units[q].filter((u) => !u.retreating && sim.atWar(n.id, u.nation));
    const already = state.battles.find((b) => b.province === q)?.attackers.map((id) => state.divisions.get(id)!).filter((d) => d && !stopped.has(d.id) && sim.isFriend(n.id, d.nation)) ?? [];
    const near = sides.flatMap((p) => ready.get(p) ?? []);
    const chance = forecast(sim, [...already, ...near], q, defenders);
    // Cities matter most, then enemies who have pushed forward and can be cut off.
    const score = (staff.aims.has(map.stateOf[q]) ? 3 : 0) + 0.5 * map.points[q] + 4 * surrounded(staff, q) + Math.min(4, chance) - 0.3 * threat(staff, q);
    return { q, defenders, already, near, chance, score };
  }).filter((t) => t.chance >= (t.defenders.length > 0 ? needed(t.defenders) : eager)).sort((a, b) => b.score - a.score || a.q - b.q);

  for (const { q, defenders, already, near } of targets) {
    const candidates = near.filter((d) => !used.has(d.id)).sort((a, b) => power(b) - power(a) || a.id - b.id);
    if (candidates.length === 0) continue;
    /** True when a division can leave its place without opening it to the enemy. */
    const spare = (d: Division) => left.get(d.province)! > 1 || threat(staff, d.province, q) === 0;
    const send = (d: Division, support: boolean) => {
      used.add(d.id);
      if (!support) left.set(d.province, left.get(d.province)! - 1);
      queue.push({ type: 'move', nation: n.id, units: [d.id], to: q, support });
    };

    if (defenders.length === 0) {
      if (taken.has(q)) continue;
      // Empty land is taken by whoever can be spared, unless the enemy would crush them there.
      const counter = threat(staff, q);
      const d = candidates.filter(spare).find((c) => counter <= 2.5 * power(c) || map.points[q] > 0 || surrounded(staff, q) >= 0.6);
      if (d) {
        taken.add(q);
        send(d, false);
      }
      continue;
    }

    const team = [...already];
    const joining: Division[] = [];
    for (const d of candidates) {
      if (forecast(sim, team, q, defenders) >= 3.5) break;
      team.push(d);
      joining.push(d);
    }
    if (joining.length === 0 || forecast(sim, team, q, defenders) < needed(defenders)) continue;
    // Somebody has to take the ground: those who can be spared, or else whoever leaves the smallest hole.
    let movers = joining.filter(spare).slice(0, 3);
    if (movers.length === 0 && !already.some((d) => !d.support)) {
      movers = [joining.reduce((a, b) => (threat(staff, b.province, q) < threat(staff, a.province, q) ? b : a))];
      if (threat(staff, movers[0].province, q) > force[movers[0].province]) movers = [];
    }
    for (const d of joining) send(d, !movers.includes(d));
  }
  return used;
}

/** A place to hold, on the front or one step behind it. */
interface Station {
  province: number;
  danger: number;
  value: number;
  most: number;
  want: number;
  have: number;
}

/**
 * Where a war has bogged down, or the enemy is worn out, the generals mass for a push against one point: the place on the
 * front that faces the weakest part of the enemy line. Returns -1 when there is no reason for a push.
 */
function mainEffort({ sim, n, force, front, aims, stalled }: Staff, there: Map<number, number>): number {
  const { map, state } = sim;
  const inviting = sim.living().some((o) => sim.atWar(n.id, o.id) && weariness(o) > INVITING);
  if (!stalled && !inviting) return -1;
  let best = -1;
  let least = Infinity;
  for (const [p, foes] of front) {
    // Nobody shifts the whole push every time the enemy moves a division.
    const massed = 0.25 * (there.get(p) ?? 0);
    for (const q of foes) {
      const score = force[q] - massed - (aims.has(map.stateOf[q]) ? 1 : 0) - 0.05 * map.points[q] + (weariness(sim.nation(state.controller[q])) > INVITING ? 0 : 1);
      if (score < least) [best, least] = [p, score];
    }
  }
  return best;
}

/**
 * Lines up the rest along the front, keeping everyone who already stands in a good place. Land that is cut off from the
 * rest gets its own line, and only those with nothing to hold where they are take ship.
 */
function defend(staff: Staff, list: Division[], fronts: Post[][]): void {
  const { sim, supply, n, force, front } = staff;
  const { map, queue } = sim;
  if (list.length === 0) return;
  const { zone } = sim.zonesFor(n.id);
  /** How many already stand in a place or are on their way there. */
  const there = new Map<number, number>();
  for (const d of list) there.set(bound(d), (there.get(bound(d)) ?? 0) + 1);
  const stations = new Map<number, Station[]>();
  const known = new Set<number>();
  const add = (province: number, danger: number, value: number, most: number) => {
    if (known.has(province) || zone[province] === 0) return;
    known.add(province);
    const station = { province, danger, value: value + (there.has(province) ? 0.5 : 0), most: Math.max(1, most), want: 0, have: 0 };
    const list = stations.get(zone[province]);
    if (list) list.push(station);
    else stations.set(zone[province], [station]);
  };
  const addFront = (province: number, foes: number[], scale: number) => {
    const danger = foes.reduce((sum, q) => sum + force[q], 0);
    const capital = province === sim.capitalProvince(n) ? 6 : 0;
    // A quiet stretch needs a watch, not a crowd.
    const aim = foes.some((q) => staff.aims.has(map.stateOf[q])) ? 2 : 0;
    add(province, danger, scale * (3 * danger + 0.4 * map.points[province] + capital + aim), danger > 0 ? Math.floor(supply.room(province)) : 1);
  };
  for (const [p, foes] of front) addFront(p, foes, 1);
  for (const o of sim.living()) {
    if (o.id !== n.id && sim.isFriend(n.id, o.id)) for (const post of fronts[o.id]) addFront(post.province, post.foes, front.size > 0 ? 0.2 : 0.8);
  }
  if (known.size === 0) return;

  // Those who stand in land without a front of its own.
  const stranded: Division[] = [];
  const armies = new Map<number, Division[]>();
  for (const d of list) {
    const to = bound(d);
    const here = d.province < map.land ? zone[d.province] : 0;
    if (stations.has(here)) {
      if (armies.has(here)) armies.get(here)!.push(d);
      else armies.set(here, [d]);
    } else if (!(to < map.land && stations.has(zone[to]))) stranded.push(d);
  }

  const weakest = mainEffort(staff, there);
  for (const [z, army] of armies) {
    const posts = stations.get(z)!;
    let spare = army.length;
    const give = (post: Station) => {
      if (spare === 0 || post.want >= post.most) return;
      post.want++;
      spare--;
    };
    posts.sort((a, b) => b.value - a.value || a.province - b.province);
    const index = new Map(posts.map((p) => [p.province, p]));
    const covered = (p: number) => {
      for (let k = map.first[p]; k < map.first[p + 1]; k++) if (index.get(map.neighbor[k])?.want) return true;
      return false;
    };
    // First where the enemy stands, then along the quiet stretches in steps, then the gaps between.
    for (const post of posts) if (post.danger > 0) give(post);
    const spearhead = index.get(weakest);
    if (spearhead) while (spare > 0 && spearhead.want < Math.min(spearhead.most, Math.ceil(army.length * SPEARHEAD))) give(spearhead);
    for (const post of posts) if (post.want === 0 && !covered(post.province)) give(post);
    for (const post of posts) if (post.want === 0) give(post);
    // Whoever is left strengthens the places that are pressed hardest.
    while (spare > 0) {
      let best: Station | null = null;
      let most = 0;
      for (const post of posts) {
        // Those already there are not sent away for a small gain.
        const stay = post.want < (there.get(post.province) ?? 0) ? 1.6 : 1;
        const score = post.want < post.most ? (stay * (post.value + 0.2)) / (post.want + 1) : 0;
        if (score > most) [best, most] = [post, score];
      }
      if (!best) break;
      give(best);
    }

    const idle: Division[] = [];
    for (const d of army.sort((a, b) => power(b) - power(a) || a.id - b.id)) {
      const post = index.get(bound(d));
      if (post && post.have < post.want) post.have++;
      else idle.push(d);
    }
    const taken = new Set<number>();
    for (const post of posts) {
      while (post.have < post.want) {
        let best: Division | null = null;
        let near = Infinity;
        for (const d of idle) {
          const km = taken.has(d.id) ? Infinity : distanceKm(map.vec, map.radiusKm, d.province, post.province);
          if (km < near) [best, near] = [d, km];
        }
        if (!best) break;
        taken.add(best.id);
        post.have++;
        if (bound(best) !== post.province) queue.push({ type: 'move', nation: n.id, units: [best.id], to: post.province });
      }
    }
    reserves(staff, idle.filter((d) => !taken.has(d.id)), posts);
  }

  ship(staff, list, stranded, [...stations.values()].flat());
}

/** Ships carry those without a front to where they are most needed, wave after wave. Some always stay at home. */
function ship({ sim, n, size }: Staff, list: Division[], stranded: Division[], stations: Station[]): void {
  if (stranded.length === 0) return;
  const { map, queue, state } = sim;
  const { zone, ports } = sim.zonesFor(n.id);
  const { water } = sim.paths;
  /** The best places that can be reached from a piece of land over the sea. */
  const goals = new Map<number, Station[]>();
  const reach = (from: number) => {
    let list = goals.get(from);
    if (!list) {
      const seas = new Set((ports[from] ?? []).map((p) => water[p]));
      list = stations.filter((g) => ports[zone[g.province]]?.some((p) => seas.has(water[p]))).sort((a, b) => b.value - a.value || a.province - b.province).slice(0, 6);
      goals.set(from, list);
    }
    return list;
  };
  const capital = sim.capitalProvince(n);
  const home = capital !== NONE && state.controller[capital] === n.id ? zone[capital] : 0;
  const inside = (d: Division) => bound(d) < map.land && zone[bound(d)] === home;
  let guard = list.filter(inside).length - Math.ceil(size * (seaDanger(sim, n.id) >= SAIL_RISK ? MOST_STAY : sim.threats(n.id).length > 0 ? STRONG_GUARD : HOME_GUARD));
  stranded.forEach((d, i) => {
    if (d.path.length > 0 || !rested(d) || (state.day + d.id) % WAVE_DAYS !== 0) return;
    const coast = reach(zone[d.province]);
    if (coast.length === 0) return;
    if (home > 0 && inside(d) && guard-- <= 0) return;
    queue.push({ type: 'move', nation: n.id, units: [d.id], to: coast[i % coast.length].province, sea: true });
  });
}

/**
 * Those whom the line does not need wait close behind it. Who is near already stays put; the rest march up to the places
 * behind the hardest pressed stretches.
 */
function reserves({ sim, supply, n }: Staff, list: Division[], posts: Station[]): void {
  if (list.length === 0) return;
  const { map, state, queue } = sim;
  const near = new Set(posts.map((p) => p.province));
  /** Friendly places one step behind the front, those behind the most danger first. */
  const behind: number[] = [];
  let edge = [...posts].sort((a, b) => b.danger - a.danger || a.province - b.province).map((p) => p.province);
  for (let step = 0; step < 2; step++) {
    const next: number[] = [];
    for (const p of edge) {
      for (let k = map.first[p]; k < map.first[p + 1]; k++) {
        const q = map.neighbor[k];
        if (map.kind[k] > LINK.strait || near.has(q) || !sim.isFriend(n.id, state.controller[q])) continue;
        near.add(q);
        next.push(q);
        if (step === 0) behind.push(q);
      }
    }
    edge = next;
  }
  if (behind.length === 0) return;
  let at = 0;
  let filled = 0;
  for (const d of list) {
    if (near.has(bound(d))) continue;
    if (filled >= Math.max(1, Math.floor(supply.room(behind[at % behind.length])))) [at, filled] = [at + 1, 0];
    filled++;
    queue.push({ type: 'move', nation: n.id, units: [d.id], to: behind[at % behind.length] });
  }
}

/** Those whom a nation went to war against, but does not meet on any front of its own. */
function overseasFoes({ sim, n, front }: Staff): Set<number> {
  const { state } = sim;
  const foes = new Set(state.wars.flatMap((w) => w.goals.filter((g) => g.by === n.id && sim.atWar(n.id, g.target)).map((g) => g.target)));
  if (foes.size > 0) for (const places of front.values()) for (const q of places) foes.delete(state.controller[q]);
  return foes;
}

/** Longest voyage in km to open a second front. */
const SECOND_FRONT_KM = 4500;

/**
 * Plans landings on enemy coasts. Returns the divisions that take part. `goals` are those it went to war against and can
 * only reach by sea: no other front keeps it from sailing for them.
 */
function land(sim: Sim, n: Nation, own: Division[], hasFront: boolean, goals: Set<number>, danger: number, force: Float32Array): Set<number> {
  const { state, map, rng, queue } = sim;
  const plan = n.landing;
  if (plan) {
    const units = plan.units.map((id) => state.divisions.get(id)).filter((d): d is Division => d !== undefined && d.nation === n.id);
    const old = state.day - plan.since;
    if (units.length === 0 || old > 75 || !sim.atWar(n.id, state.controller[plan.to]) || state.controller[plan.from] !== n.id) {
      n.landing = null;
      return new Set();
    }
    if (!plan.sailing) {
      const there = units.filter((d) => d.province === plan.from);
      // Someone who was stopped on the way sets out again.
      const late = units.filter((d) => d.province !== plan.from && d.path.length === 0 && d.battle < 0 && !d.retreating);
      if (late.length > 0) queue.push({ type: 'move', nation: n.id, units: late.map((d) => d.id), to: plan.from, sea: true });
      if (there.length >= 0.75 * units.length || (old > ASSEMBLE_DAYS && there.length > 0)) {
        plan.sailing = true;
        plan.units = there.map((d) => d.id);
        queue.push({ type: 'move', nation: n.id, units: plan.units, to: plan.to, sea: true });
      }
    } else if (units.every((d) => d.province < map.land && d.path.length === 0)) n.landing = null;
    return new Set(plan.units);
  }
  // Those who can reach the enemy in no other way take more risks.
  // With no border to fight on, even a small army takes ship.
  const eager = goals.size > 0;
  if (danger > (hasFront && !eager ? 0.45 : LAND_RISK) || own.length < (hasFront ? 4 : 2) || !rng.chance(!hasFront ? 0.2 : eager ? 0.08 : 0.015)) return new Set();
  const ports: number[] = [];
  for (const s of sim.statesOf[n.id]) for (const p of map.states[s].provinces) if (map.coastal[p] && state.controller[p] === n.id) ports.push(p);
  if (ports.length === 0) return new Set();
  const enemies = state.nations.map((o) => sim.atWar(n.id, o.id));
  const { water } = sim.paths;
  const seas = new Set(ports.map((p) => water[p]));
  let [to, from] = [-1, -1];
  let most = -Infinity;
  for (let p = 0; p < map.land; p++) {
    const holder = state.controller[p];
    if (!map.coastal[p] || holder === NONE || !enemies[holder] || !seas.has(water[p])) continue;
    // Coasts that belong to an ally come first, and most of all the capital of one that has fallen.
    const owner = state.owner[map.stateOf[p]];
    const ally = owner !== NONE && owner !== holder && !enemies[owner] ? sim.nation(owner) : null;
    const rescue = !ally ? 0 : ally.beaten && sim.capitalProvince(ally) === p ? 6 : 2;
    const port = ports[(p * 7 + state.day) % ports.length];
    const score = map.points[p] * 0.6 + rescue + (hasFront && goals.has(holder) ? 5 : 0) - 2.5 * force[p] - distanceKm(map.vec, map.radiusKm, p, port) / 700 + rng.range(0, 3);
    if (score > most) [to, from, most] = [p, port, score];
  }
  if (to < 0) return new Set();
  // Sail from the port nearest to the goal.
  for (const p of ports) if (water[p] === water[to] && (water[from] !== water[to] || distanceKm(map.vec, map.radiusKm, p, to) < distanceKm(map.vec, map.radiusKm, from, to))) from = p;
  // An enemy that can only be reached by sea is worth any voyage.
  if (hasFront && !goals.has(state.controller[to]) && distanceKm(map.vec, map.radiusKm, from, to) > SECOND_FRONT_KM) return new Set();
  // Where the sea is the only way, a landing is the whole war, and it goes in strength.
  const wanted = Math.ceil(force[to] * 2.5 + 2);
  const size = Math.max(2, hasFront ? Math.min(10, wanted, Math.floor(own.length * (eager ? 0.4 : 0.25))) : Math.min(16, Math.max(wanted, Math.ceil(own.length * 0.4)), Math.floor(own.length * 0.6)));
  // Only those who can get to the port, over land or by ship.
  const { zone, ports: harbours } = sim.zonesFor(n.id);
  const reaches = (d: Division) => zone[d.province] === zone[from] || (harbours[zone[d.province]] ?? []).some((p) => water[p] === water[from]);
  const team = own.filter((d) => d.battle < 0 && !d.retreating && d.province < map.land && d.strength > 0.6 && reaches(d))
    .sort((a, b) => distanceKm(map.vec, map.radiusKm, a.province, from) - distanceKm(map.vec, map.radiusKm, b.province, from) || a.id - b.id).slice(0, size);
  if (team.length < (hasFront ? 2 : 1)) return new Set();
  n.landing = { from, to, units: team.map((d) => d.id), since: state.day, sailing: false };
  queue.push({ type: 'move', nation: n.id, units: n.landing.units, to: from, sea: true });
  return new Set(n.landing.units);
}
