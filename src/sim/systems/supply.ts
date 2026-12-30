import { LINK } from '../../mapbuild/links.ts';
import { DIVISIONS, EQUIPMENT, GROUND } from '../../content/forces.ts';
import { TERRAINS } from '../../mapbuild/provinces.ts';
import { type Division, NONE, type Sim } from '../world.ts';
import { reserves } from './economy.ts';
import { weariness } from './combat.ts';
import { bury, seaDanger } from './movement.ts';

const SPEED = TERRAINS.map((t) => GROUND[t].speed);
/** Divisions that a place can feed next to the capital, and the way over good roads that cuts this to a third. */
const [MOST, REACH_KM] = [18, 850];
/** How far away supplies seem to start: in home cities, in ports, and in the countryside at home. */
const [FROM_CITY, FROM_PORT, FROM_LAND] = [120, 420, 1500];
const CITY_POINTS = 8;

/** How many divisions every land province can feed. */
export class Supply {
  readonly reach: Float32Array;
  private readonly ease: Float32Array;

  constructor(land: number) {
    this.reach = new Float32Array(land).fill(Infinity);
    this.ease = new Float32Array(land);
  }

  /** Looks at everyone's land, or only at that of nations at war. */
  measure(sim: Sim, everyone: boolean): void {
    const { map, state, paths } = sim;
    const { reach, ease } = this;
    const danger = new Float32Array(state.nations.length);
    const busy = new Uint8Array(state.size);
    for (const n of sim.living()) {
      const fighting = sim.fighting(n.id) || n.beaten;
      busy[n.id] = everyone || fighting ? 1 : 0;
      danger[n.id] = fighting ? seaDanger(sim, n.id) : 0;
    }
    for (let p = 0; p < map.land; p++) {
      if (!busy[state.controller[p]]) continue;
      reach[p] = Infinity;
      const s = map.stateOf[p];
      ease[p] = (1 + state.damage[s]) / ((0.5 + 0.3 * state.infrastructure[s]) * SPEED[map.terrain[p]]);
      const holder = state.controller[p];
      const own = state.owner[s] === holder;
      if (own) reach[p] = map.points[p] >= CITY_POINTS ? FROM_CITY : FROM_LAND;
      if (map.coastal[p]) reach[p] = Math.min(reach[p], FROM_PORT + 1800 * danger[holder] + (own ? 0 : 350));
    }
    for (const n of sim.living()) {
      const seat = sim.seatProvince(n);
      if (busy[n.id] && seat !== NONE && sim.isFriend(n.id, state.controller[seat])) reach[seat] = 0;
    }
    paths.flood(reach, state.controller, sim.friends, state.size, ease, busy);
  }

  /** Divisions that can live well in a province. */
  room(province: number): number {
    return MOST * Math.exp(-this.reach[province] / REACH_KM);
  }
}

/** For how long an attack is still felt, and how much of a worn-out army's recovery it takes away. */
const [SHAKEN_DAYS, SHAKEN_SLOW] = [20, 0.75];

/** How fast a lone division rests on enemy soil, next to at home, and what each friend close by adds, up to three of them. */
const [ABROAD_REST, COMPANY, MOST_COMPANY] = [0.35, 0.15, 3];

/** Divisions of its own side in the same province or right next to it. */
function company(sim: Sim, d: Division): number {
  const { map } = sim;
  const friends = (p: number) => sim.units[p].filter((u) => u !== d && !u.retreating && sim.isFriend(d.nation, u.nation)).length;
  let count = friends(d.province);
  for (let k = map.first[d.province]; k < map.first[d.province + 1] && count < MOST_COMPANY; k++) {
    if (map.kind[k] <= LINK.strait) count += friends(map.neighbor[k]);
  }
  return Math.min(MOST_COMPANY, count);
}

/** A day of rest, digging, hunger and fresh troops for every division. */
export function upkeep(sim: Sim, supply: Supply): void {
  const { state, map } = sim;
  const { land } = map;
  const nations = state.nations.map((n) => ({ n, people: n.alive ? reserves(sim, n) : 0 }));
  for (const d of [...state.divisions.values()]) {
    const kind = DIVISIONS[d.kind];
    const { n } = nations[d.nation];
    if (d.province < land) {
      const crowd = sim.units[d.province].length;
      const fed = Math.min(1, supply.room(d.province) / crowd);
      d.supply += (fed - d.supply) * 0.25;
    } else d.supply = Math.max(0.3, d.supply - 0.03);
    if (d.supply < 0.35) {
      const loss = Math.min(d.strength, (0.35 - d.supply) * 0.035);
      d.strength -= loss;
      bury(sim, d.nation, loss * kind.men * 0.5);
      if (d.strength < 0.1) {
        sim.removeDivision(d);
        continue;
      }
    }
    // Whoever is attacked has no more rest than whoever attacks.
    const resting = d.battle < 0 && (d.retreating || !sim.unitsWithBattle.has(d.province));
    if (resting) {
      const most = kind.org * (0.35 + 0.65 * d.supply);
      // A worn-out army does not get over one attack before the next comes, so attacks on it add up.
      const shaken = state.day - d.hit < SHAKEN_DAYS ? 1 - SHAKEN_SLOW * weariness(n) : 1;
      // On enemy soil there are no barracks and no friendly faces, so it takes longer to get its breath back.
      // A spearhead with others at its side looks after itself better than one on its own.
      const abroad = d.province < land && sim.atWar(d.nation, state.owner[map.stateOf[d.province]]) ? ABROAD_REST + COMPANY * company(sim, d) : 1;
      if (d.org < most) d.org = Math.min(most, d.org + kind.org * (d.arrives > 0 ? 0.05 : 0.13) * shaken * abroad);
      else d.org += (most - d.org) * 0.2;
      // Worn-out troops dig new trenches slowly between one attack and the next.
      if (d.path.length === 0) d.dug = Math.min(1, d.dug + 0.09 * (1 - 0.7 * weariness(n)));
    }
    if (d.strength >= 1 || d.supply < 0.3 || d.province >= land) continue;
    // Fresh men and weapons come as far as there are any.
    let step = Math.min(1 - d.strength, resting ? 0.035 : 0.012);
    kind.needs.forEach((need, k) => {
      if (need > 0) step = Math.min(step, k === 0 ? n.stock[k] / need : 0.4 * step + n.stock[k] / need);
    });
    const pool = nations[d.nation];
    step = Math.max(0, Math.min(step, pool.people / kind.men));
    if (step === 0) continue;
    pool.people -= step * kind.men;
    kind.needs.forEach((need, k) => (n.stock[k] = Math.max(0, n.stock[k] - need * step)));
    d.strength += step;
    d.skill = Math.max(0, d.skill - step * 0.4 * d.skill);
  }
}

/** Once a month, warships of nations at war sink each other. */
export function navalWar(sim: Sim): void {
  const { size } = sim.state;
  const lost = new Map<number, number>();
  for (const a of sim.living()) {
    if (a.fleet < 1) continue;
    let foes = 0;
    for (const b of sim.living()) if (sim.hostile[a.id * size + b.id]) foes += b.fleet;
    if (foes > 0) lost.set(a.id, Math.min(a.fleet * 0.12, 0.05 * foes * sim.rng.range(0.4, 1.6)));
  }
  for (const [id, ships] of lost) sim.nation(id).fleet -= ships;
}

/** Equipment that every army lacks: EQUIPMENT.length numbers per nation. */
export function shortages(sim: Sim): Float64Array {
  const kinds = EQUIPMENT.length;
  const out = new Float64Array(sim.state.nations.length * kinds);
  for (const d of sim.state.divisions.values()) {
    const { needs } = DIVISIONS[d.kind];
    for (let k = 0; k < kinds; k++) out[d.nation * kinds + k] += needs[k] * (1 - d.strength);
  }
  return out;
}
