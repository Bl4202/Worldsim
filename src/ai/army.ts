import { DIVISIONS } from '../content/forces.ts';
import { LINK } from '../mapbuild/links.ts';
import { distanceKm } from '../sim/map.ts';
import { weigh } from '../sim/systems/combat.ts';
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
const [ORDERS_DAYS, GARRISON_DAYS] = [2, 30];
const ASSEMBLE_DAYS = 28;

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
    } else if ((day + n.id) % GARRISON_DAYS === 0) garrison(sim, n, own[n.id]);
  }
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

function campaign(sim: Sim, supply: Supply, n: Nation, own: Division[], fronts: Post[][], force: Float32Array): void {
  const { state, map, rng } = sim;
  const mine = fronts[n.id];
  const posts: { province: number; foes: number[]; weight: number }[] = [];
  const add = (post: Post, scale: number) => {
    let foes = post.foes;
    if (scale < 1) foes = foes.filter((q) => sim.atWar(n.id, state.controller[q]));
    if (foes.length === 0) return;
    let weight = 1 + 0.08 * map.points[post.province];
    let prize = 0;
    for (const q of foes) {
      weight += 0.9 * force[q];
      prize = Math.max(prize, map.points[q]);
    }
    // No more divisions than the land can feed.
    posts.push({ province: post.province, foes, weight: (weight + 0.12 * prize) * scale * Math.min(1, 0.15 + supply.room(post.province) / 4) });
  };
  for (const post of mine) add(post, 1);
  const danger = seaDanger(sim, n.id);
  for (const o of sim.living()) if (o.id !== n.id && fronts[o.id].length > 0 && sim.isFriend(n.id, o.id)) for (const post of fronts[o.id]) add(post, mine.length > 0 ? 0.25 : 0.7);

  const landing = land(sim, n, own, mine.length > 0, danger, force);
  let free = own.filter((d) => d.battle < 0 && !d.retreating && !landing.has(d.id) && d.province < map.land);
  // Someone always guards the capital while an enemy stands near it.
  const home = sim.capitalProvince(n);
  if (home !== NONE && state.controller[home] === n.id && free.length > 0 && !own.some((d) => d.battle >= 0 && d.province === home && d.path.length === 0)) {
    let danger = 0;
    for (let k = map.first[home]; k < map.first[home + 1]; k++) if (map.kind[k] <= LINK.strait && sim.atWar(n.id, state.controller[map.neighbor[k]])) danger = 1;
    if (danger > 0 || own.length < 4) {
      const guard = free.reduce((a, b) => (distanceKm(map.vec, map.radiusKm, b.province, home) < distanceKm(map.vec, map.radiusKm, a.province, home) ? b : a));
      if (guard.province !== home && guard.path.at(-1) !== home) sim.queue.push({ type: 'move', nation: n.id, units: [guard.id], to: home });
      else if (guard.province === home && guard.path.length > 0 && !sim.atWar(n.id, state.controller[guard.path[0]])) sim.queue.push({ type: 'halt', nation: n.id, units: [guard.id] });
      // A lone army still has to attack at some point.
      if (own.length > 1 || force[home] < 0.5) free = free.filter((d) => d !== guard);
    }
  }
  if (home !== NONE && state.controller[home] === n.id && own.length > 5) posts.push({ province: home, foes: [], weight: posts.reduce((sum, p) => sum + p.weight, 0) * 0.05 });
  if (posts.length === 0) return;
  const used = assault(sim, supply, n, free, posts, danger, force);

  // Attacks that go nowhere are called off.
  const stuck: number[] = [];
  for (const d of own) {
    if (d.battle < 0 || d.path.length === 0 || d.retreating) continue;
    const battle = state.battles.find((b) => b.id === d.battle);
    if (battle && battle.odds < 0.22 && sim.now - battle.since > 2 * state.dayHours && rng.chance(0.5)) stuck.push(d.id);
  }
  if (stuck.length > 0) sim.queue.push({ type: 'halt', nation: n.id, units: stuck });
  distribute(sim, n, free.filter((d) => !used.has(d.id)), posts, danger < 0.6);
}

/** Attacks where the odds are good, and walks in where nobody is left. */
function assault(sim: Sim, supply: Supply, n: Nation, free: Division[], posts: Post[], danger: number, force: Float32Array): Set<number> {
  const { state, map, queue, rng } = sim;
  const used = new Set<number>();
  const at = new Map<number, Division[]>();
  for (const d of free) {
    if (d.arrives > 0 && d.path.length > 0 && sim.atWar(n.id, state.controller[d.path[0]])) {
      used.add(d.id);
      continue;
    }
    const kind = DIVISIONS[d.kind];
    if (d.org > 0.5 * kind.org && d.strength > 0.3 && d.supply > 0.25) at.set(d.province, [...(at.get(d.province) ?? []), d]);
  }
  const from = new Map<number, number[]>();
  for (const post of posts) if (at.has(post.province)) for (const q of post.foes) from.set(q, [...(from.get(q) ?? []), post.province]);
  if (from.size === 0) return used;
  const foes = new Map(posts.map((p) => [p.province, p.foes]));
  const threatened = (p: number) => foes.get(p)?.some((q) => force[q] > 0.3) ?? false;
  const boldness = Math.min(1.2, 0.4 + 0.5 * ambition(n)) + (danger > 0.8 ? -0.1 : 0);
  const targets = [...from].map(([q, sides]) => {
    const defenders = sim.units[q].filter((u) => !u.retreating && sim.atWar(n.id, u.nation));
    const near = sides.flatMap((p) => at.get(p)!);
    const already = state.battles.find((b) => b.province === q)?.attackers.map((id) => state.divisions.get(id)!).filter((d) => d && sim.isFriend(n.id, d.nation)) ?? [];
    return { q, defenders, near, already, odds: weigh(sim, [...near, ...already], q, defenders), prize: map.points[q] };
  }).sort((a, b) => Math.min(6, b.odds) + 0.15 * b.prize - Math.min(6, a.odds) - 0.15 * a.prize || a.q - b.q);
  for (const { q, defenders, near, already } of targets) {
    if (supply.room(q) < 0.12 && defenders.length === 0 && map.points[q] === 0 && rng.chance(0.7)) continue;
    const ready = near.filter((d) => !used.has(d.id));
    if (ready.length === 0) continue;
    if (defenders.length === 0) {
      // One division is enough to take an empty place, unless its own place would be lost by that.
      const d = ready.reduce((a, b) => (DIVISIONS[b.kind].speed * b.org > DIVISIONS[a.kind].speed * a.org ? b : a));
      if (sim.units[d.province].length < 2 && threatened(d.province) && rng.chance(0.75)) continue;
      used.add(d.id);
      queue.push({ type: 'move', nation: n.id, units: [d.id], to: q });
      continue;
    }
    const team: Division[] = [...already];
    const left = new Map<number, number>();
    for (const d of ready) left.set(d.province, (left.get(d.province) ?? 0) + 1);
    const wanted = 1.7 - 0.4 * boldness;
    for (const d of ready.sort((a, b) => DIVISIONS[b.kind].worth * b.org * b.strength - DIVISIONS[a.kind].worth * a.org * a.strength || a.id - b.id)) {
      if (weigh(sim, team, q, defenders) > wanted * 1.5) break;
      // Somebody has to keep the line.
      if (left.get(d.province)! < 2 && sim.units[d.province].length < 2 && rng.chance(0.6)) continue;
      left.set(d.province, left.get(d.province)! - 1);
      team.push(d);
    }
    if (team.length === already.length || weigh(sim, team, q, defenders) < wanted) continue;
    const units = team.filter((d) => !already.includes(d)).map((d) => d.id);
    units.forEach((id) => used.add(id));
    queue.push({ type: 'move', nation: n.id, units, to: q });
  }
  return used;
}

/** Plans landings on enemy coasts. Returns the divisions that take part. */
function land(sim: Sim, n: Nation, own: Division[], hasFront: boolean, danger: number, force: Float32Array): Set<number> {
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
      if (there.length >= 0.75 * units.length || (old > ASSEMBLE_DAYS && there.length > 1)) {
        plan.sailing = true;
        plan.units = there.map((d) => d.id);
        queue.push({ type: 'move', nation: n.id, units: plan.units, to: plan.to, sea: true });
      }
    } else if (units.every((d) => d.province < map.land && d.path.length === 0)) n.landing = null;
    return new Set(plan.units);
  }
  if (danger > 0.45 || own.length < 4 || !rng.chance(hasFront ? 0.015 : 0.09)) return new Set();
  const ports: number[] = [];
  for (const s of sim.statesOf[n.id]) for (const p of map.states[s].provinces) if (map.coastal[p] && state.controller[p] === n.id) ports.push(p);
  if (ports.length === 0) return new Set();
  let [to, from] = [-1, -1];
  let most = -Infinity;
  for (const o of sim.living()) {
    if (!sim.atWar(n.id, o.id)) continue;
    for (const s of sim.statesOf[o.id]) {
      if (!map.states[s].coastal) continue;
      for (const p of map.states[s].provinces) {
        if (!map.coastal[p] || !sim.atWar(n.id, state.controller[p])) continue;
        const port = ports[(p * 7 + state.day) % ports.length];
        const km = distanceKm(map.vec, map.radiusKm, p, port);
        const score = map.points[p] * 0.6 - 2.5 * force[p] - km / 500 + rng.range(0, 3);
        if (score > most) [to, from, most] = [p, port, score];
      }
    }
  }
  if (to < 0) return new Set();
  // Sail from the port nearest to the goal.
  for (const p of ports) if (distanceKm(map.vec, map.radiusKm, p, to) < distanceKm(map.vec, map.radiusKm, from, to)) from = p;
  if (distanceKm(map.vec, map.radiusKm, from, to) > 4500) return new Set();
  const size = Math.max(2, Math.min(10, Math.ceil(force[to] * 2.5 + 2), Math.floor(own.length * (hasFront ? 0.25 : 0.6))));
  const team = own.filter((d) => d.battle < 0 && !d.retreating && d.province < map.land && d.strength > 0.6)
    .sort((a, b) => distanceKm(map.vec, map.radiusKm, a.province, from) - distanceKm(map.vec, map.radiusKm, b.province, from) || a.id - b.id).slice(0, size);
  if (team.length < 2) return new Set();
  n.landing = { from, to, units: team.map((d) => d.id), since: state.day, sailing: false };
  queue.push({ type: 'move', nation: n.id, units: n.landing.units, to: from });
  return new Set(n.landing.units);
}
