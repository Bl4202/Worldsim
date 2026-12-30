import { DIVISIONS, GROUND } from '../../content/forces.ts';
import { LINK } from '../../mapbuild/links.ts';
import { TERRAINS } from '../../mapbuild/provinces.ts';
import { chord } from '../map.ts';
import { SEA_SPEED } from '../paths.ts';
import { type Division, NONE, type Sim } from '../world.ts';
import { attack } from './combat.ts';
import { comeBack, sameSide } from './war.ts';

const SPEED = TERRAINS.map((t) => GROUND[t].speed);
const SHIP_KMH = 4 * SEA_SPEED;
/** Hours to load an army onto ships, or off them. */
const PORT_HOURS = 36;
/** The part of its organisation that a division spends on taking undefended enemy land. */
const ADVANCE_COST = 0.3;

/** How two neighbouring provinces touch: a position in the lists of links, or -1. */
export function linkBetween({ map: { first, neighbor } }: Sim, a: number, b: number): number {
  for (let n = first[a]; n < first[a + 1]; n++) if (neighbor[n] === b) return n;
  return -1;
}

/** Sends a division to a province by the quickest way. */
export function sendTo(sim: Sim, d: Division, to: number, sea: boolean, support = false): boolean {
  if (d.retreating || d.province === to) return false;
  d.support = support;
  if (d.path.length > 0 && d.path[d.path.length - 1] === to) return true;
  const path = findWay(sim, d, to, sea);
  if (!path) return false;
  follow(sim, d, path);
  return true;
}

function findWay(sim: Sim, d: Division, to: number, sea: boolean): number[] | null {
  const { map, paths, state } = sim;
  const from = d.province;
  const link = linkBetween(sim, from, to);
  if (link >= 0 && map.kind[link] <= LINK.strait) return [to];
  const open = sim.open(d.nation);
  if (from >= map.land) return null;
  const { zone: zones, ports } = sim.zonesFor(d.nation);
  const goalOpen = open[state.controller[to]] === 1;
  const near = (p: number, zone: number) => {
    for (let n = map.first[p]; n < map.first[p + 1]; n++) if (map.kind[n] <= LINK.strait && zones[map.neighbor[n]] === zone) return true;
    return false;
  };
  if (zones[from] > 0 && (goalOpen ? zones[to] === zones[from] : near(to, zones[from]))) return paths.route(from, to, state.controller, open);
  if (!sea) return null;
  // March to a port, sail, and march on from another port on the same sea.
  let [out, back]: number[] = [NONE, NONE];
  let least = Infinity;
  const { water } = paths;
  const shores = goalOpen ? ports[zones[to]] ?? [] : map.coastal[to] ? [to] : [];
  for (const sea of new Set(shores.map((p) => water[p]))) {
    const [a, there] = port(sim, ports[zones[from]], from, to, water, sea);
    const [b, here] = port(sim, shores, to, from, water, sea);
    if (there + here < least) [out, back, least] = [a, b, there + here];
  }
  if (out === NONE || back === NONE) return null;
  const voyage = paths.sail(zoneBeside(sim, out), zoneBeside(sim, back));
  const before = paths.route(from, out, state.controller, open);
  const after = paths.route(back, to, state.controller, open);
  return voyage && before && after && [...before, ...voyage, back, ...after];
}

/** The best port on one sea for someone who is in one province and has to do with another one overseas, and what it costs. */
function port({ map: { vec } }: Sim, ports: number[] | undefined, near: number, far: number, water: Uint16Array, sea: number): [number, number] {
  let best: number = NONE;
  let least = Infinity;
  for (const p of ports ?? []) {
    if (water[p] !== sea) continue;
    // The way over land takes much longer than the voyage.
    const cost = SEA_SPEED * chord(vec, p, near) + chord(vec, p, far);
    if (cost < least) [best, least] = [p, cost];
  }
  return [best, least];
}

function zoneBeside({ map }: Sim, province: number): number {
  for (let n = map.first[province]; n < map.first[province + 1]; n++) if (map.kind[n] === LINK.coast) return map.neighbor[n];
  return NONE;
}

/** Transports whose landing was called off or beaten back make for the nearest harbour of their own. */
export function comeAshore(sim: Sim): void {
  const { map, paths, state } = sim;
  for (const d of state.divisions.values()) {
    if (d.province < map.land || d.path.length > 0 || d.battle >= 0 || d.retreating) continue;
    let port: number = NONE;
    let least = Infinity;
    for (let p = 0; p < map.land; p++) {
      if (!map.coastal[p] || paths.water[p] !== paths.water[d.province] || !sim.isFriend(d.nation, state.controller[p])) continue;
      // Any friend's harbour will do, but its own is better.
      const km = chord(map.vec, p, d.province) * (state.controller[p] === d.nation ? 1 : 3);
      if (km < least) [port, least] = [p, km];
    }
    const voyage = port === NONE ? null : paths.sail(d.province, zoneBeside(sim, port));
    if (!voyage) continue;
    follow(sim, d, [...(voyage[0] === d.province ? voyage.slice(1) : voyage), port]);
  }
}

/** Starts out on a way. The first step may be an attack. */
export function follow(sim: Sim, d: Division, path: number[]): void {
  // Turning around costs the time already spent on the road, but carrying on does not.
  if (d.arrives > 0 && d.path[0] === path[0]) {
    d.path = path;
    return;
  }
  sim.leaveBattle(d);
  d.path = path;
  d.arrives = 0;
  setOut(sim, d);
}

export function halt(sim: Sim, d: Division): void {
  sim.leaveBattle(d);
  d.path = [];
  d.arrives = 0;
  d.retreating = false;
  d.support = false;
}

/** True when a province holds divisions that would fight this nation. */
export function defended(sim: Sim, province: number, nation: number): boolean {
  for (const u of sim.units[province]) if (!u.retreating && sim.atWar(u.nation, nation)) return true;
  return false;
}

export function setOut(sim: Sim, d: Division): void {
  const next = d.path[0];
  const { map, now } = sim;
  if (next < map.land && !d.retreating && defended(sim, next, d.nation)) {
    attack(sim, d, next);
    return;
  }
  // There is nobody left to support an attack against.
  if (d.support) return halt(sim, d);
  const n = linkBetween(sim, d.province, next);
  if (n < 0) return halt(sim, d);
  const kind = map.kind[n];
  const hours = kind === LINK.sea ? map.km[n] / SHIP_KMH : kind === LINK.coast ? PORT_HOURS
    : map.km[n] / (DIVISIONS[d.kind].speed * SPEED[map.terrain[next]] * (0.5 + 0.5 * d.supply) * (d.retreating ? 1.3 : 1));
  d.left = now;
  d.arrives = now + Math.max(1, Math.ceil(hours));
  d.dug = 0;
  sim.expect(d);
}

/** Moves in everyone who arrives this hour. */
export function arrivals(sim: Sim): void {
  const ids = sim.arrivals.get(sim.now);
  if (!ids) return;
  sim.arrivals.delete(sim.now);
  ids.sort((a, b) => a - b);
  for (const id of ids) {
    const d = sim.state.divisions.get(id);
    if (d && d.arrives === sim.now && d.path.length > 0) arrive(sim, d);
  }
}

function arrive(sim: Sim, d: Division): void {
  const { state, map } = sim;
  const next = d.path[0];
  d.arrives = 0;
  if (next < map.land) {
    const holder = state.controller[next];
    if (!sim.isFriend(d.nation, holder)) {
      // Peace was made on the way, or the way back has been cut off.
      if (!sim.atWar(d.nation, holder) || d.retreating) {
        d.retreating = false;
        return halt(sim, d);
      }
      if (defended(sim, next, d.nation)) return attack(sim, d, next);
      capture(sim, next, d.nation);
      // A breakthrough runs out of breath: supplies fall behind and men are left to hold what was taken.
      if (sim.atWar(d.nation, state.owner[map.stateOf[next]])) d.org = Math.max(0, d.org - ADVANCE_COST * DIVISIONS[d.kind].org);
      if (!sim.isFriend(d.nation, state.controller[next])) return halt(sim, d);
    }
  } else if (!passSea(sim, d)) return;
  d.path.shift();
  sim.place(d, next);
  d.retreating = false;
  if (d.path.length > 0) setOut(sim, d);
}

/** Enemy ships catch some of the transports. */
function passSea(sim: Sim, d: Division): boolean {
  if (!sim.fighting(d.nation)) return true;
  const danger = seaDanger(sim, d.nation);
  if (danger < 0.2 || !sim.rng.chance(danger * 0.12)) return true;
  const lost = Math.min(d.strength, sim.rng.range(0.1, 0.5) * danger);
  bury(sim, d.nation, lost * DIVISIONS[d.kind].men);
  d.strength -= lost;
  if (d.strength > 0.12) return true;
  sim.removeDivision(d);
  return false;
}

/** The enemies' part of all warships that matter to a nation, from 0 to 1. */
export function seaDanger(sim: Sim, nation: number): number {
  let [ours, theirs] = [1, 0];
  for (const { id, fleet } of sim.living()) {
    if (id === nation || sim.isFriend(nation, id)) ours += fleet;
    else if (sim.atWar(nation, id)) theirs += fleet;
  }
  return theirs / (ours + theirs);
}

export function bury(sim: Sim, nation: number, people: number): void {
  const n = sim.nation(nation);
  n.fallen += people;
  n.deaths += people;
  for (const war of sim.state.wars) for (const m of war.members) if (m.nation === nation) m.deaths += people;
}

/** An army takes a province. */
export function capture(sim: Sim, province: number, nation: number): void {
  const { state, map } = sim;
  const before = state.controller[province];
  const s = map.stateOf[province];
  const owner = state.owner[s];
  // Land of friends, and of those who are not part of this war, goes back to them.
  const to = owner !== NONE && owner !== nation && !sim.atWar(nation, owner) && !sim.nation(owner).beaten ? owner : nation;
  sim.setController(province, to);
  if (owner !== NONE && sim.nation(owner).beaten && sim.capitalProvince(sim.nation(owner)) === province && sameSide(sim, owner, nation)) comeBack(sim, sim.nation(owner));
  // Whoever is still there and cannot fight falls back at once, or is caught.
  for (const u of [...sim.units[province]]) {
    if (!sim.atWar(u.nation, nation)) continue;
    const back = u.path[0];
    if (u.retreating && back < map.land && sim.isFriend(u.nation, state.controller[back])) {
      sim.place(u, back);
      halt(sim, u);
    } else {
      bury(sim, u.nation, u.strength * DIVISIONS[u.kind].men * 0.4);
      sim.removeDivision(u);
    }
  }
  const points = map.points[province];
  for (const war of state.wars) {
    const us = war.members.find((m) => m.nation === nation);
    const them = war.members.find((m) => m.nation === before);
    if (!us || !them || us.attacker === them.attacker) continue;
    war.moved = state.day;
    us.score += 0.4 + points;
  }
  state.damage[s] = Math.min(1, state.damage[s] + 0.02);
  if (points < 9) return;
  const city = sim.world.cities[sim.world.states[s].cities.find((c) => map.cityProvince[c] === province)!];
  const capital = owner !== NONE && sim.capitalProvince(sim.nation(owner)) === province;
  const [us, them] = [sim.nation(nation).name, sim.nation(before).name];
  const text = to === nation ? `${us} takes ${city.name}${capital && before === owner ? `, the capital of ${them}` : ` from ${them}`}.` : `${us} frees ${city.name}.`;
  sim.record('battle', capital ? 1 : 0, text, [nation, before], s);
}
