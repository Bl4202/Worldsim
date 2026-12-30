import { DIVISIONS, EQUIPMENT, EQUIPMENT_INFO } from '../../content/forces.ts';
import { CONSCRIPTION, ECONOMY } from '../../content/laws.ts';
import { TRAITS, type Trait } from '../../content/leaders.ts';
import { at, FACTORIES, MINED, PEOPLE, RESOURCES } from '../../mapbuild/economy.ts';
import { type Building, type Nation, NONE, type Sim } from '../world.ts';
import { seaDanger } from './movement.ts';

/** Factory work that each building takes. */
export const BUILDING_WORK: Record<Building, number> = { civilian: 26_000, military: 19_000, dockyards: 17_000, infrastructure: 15_000 };
/** Work a factory does in a day. */
const [BUILD_PER_DAY, MAKE_PER_DAY] = [5, 4.5];
/** No more factories than this can work on one building. */
const CREW = 15;
/** A civilian factory buys this many units of a resource abroad. */
const UNITS_PER_FACTORY = 8;
const KINDS = RESOURCES.length;

export const traitSum = (nation: Nation, key: Exclude<keyof Trait, 'name' | 'tells'>): number =>
  nation.leader.traits.reduce((sum, t) => sum + ((TRAITS[t] as Trait)[key] ?? 0), 0);

/** People that could still be called up. */
export function reserves(sim: Sim, nation: Nation): number {
  return Math.max(0, sim.totals.own[nation.id] * CONSCRIPTION[nation.conscription].share - sim.totals.serving[nation.id] - nation.fallen);
}

/** Civilian factories left for building and buying after the people have what they need. */
export function freeFactories(sim: Sim, nation: Nation): number {
  const { civilian, military } = sim.totals;
  const law = ECONOMY[nation.economy];
  const needs = law.consumer * (civilian[nation.id] + military[nation.id]) * (1.25 - 0.5 * nation.stability);
  return Math.max(civilian[nation.id] * 0.08, civilian[nation.id] - needs);
}

/** What the arms factories lack, per resource, and what each nation can spare. */
function trade(sim: Sim, free: Float32Array): Float32Array {
  const { totals, state } = sim;
  const n = state.nations.length;
  const wanted = new Float32Array(n * KINDS);
  const spare = new Float32Array(KINDS);
  const missing = new Float32Array(KINDS);
  for (const nation of sim.living()) {
    EQUIPMENT.forEach((e, k) => {
      const factories = totals.military[nation.id] * nation.lines[k];
      for (const [name, units] of Object.entries(EQUIPMENT_INFO[e].needs)) wanted[nation.id * KINDS + RESOURCES.indexOf(name as never)] += units! * factories;
    });
    const cutOff = sim.fighting(nation.id) && seaDanger(sim, nation.id) > 0.75;
    for (let r = 0; r < KINDS; r++) {
      const i = nation.id * KINDS + r;
      const balance = totals.resources[i] - wanted[i];
      if (balance > 0) spare[r] += balance * (sim.fighting(nation.id) ? 0.3 : 0.6);
      else if (!cutOff) missing[r] += Math.min(-balance, free[nation.id] * 0.5 * UNITS_PER_FACTORY);
    }
  }
  // Everyone gets the same part of what they lack.
  const enough = new Float32Array(n).fill(1);
  for (const nation of sim.living()) {
    const cutOff = sim.fighting(nation.id) && seaDanger(sim, nation.id) > 0.75;
    let [need, have, bought, sold] = [0, 0, 0, 0];
    for (let r = 0; r < KINDS; r++) {
      const i = nation.id * KINDS + r;
      const balance = totals.resources[i] - wanted[i];
      const share = missing[r] > 0 ? Math.min(1, spare[r] / missing[r]) : 0;
      need += wanted[i];
      if (balance >= 0) {
        have += wanted[i];
        if (spare[r] > 0) sold += (balance * (sim.fighting(nation.id) ? 0.3 : 0.6) * Math.min(1, missing[r] / spare[r])) / UNITS_PER_FACTORY;
      } else {
        const got = cutOff ? 0 : Math.min(-balance, free[nation.id] * 0.5 * UNITS_PER_FACTORY) * share;
        have += totals.resources[i] + got;
        bought += got / UNITS_PER_FACTORY;
      }
    }
    free[nation.id] = Math.max(0, free[nation.id] - bought + sold);
    // Without materials, factories still make something from scrap.
    enough[nation.id] = need > 0 ? 0.45 + 0.55 * (have / need) : 1;
  }
  return enough;
}

/** How much more arms a nation that expects an attack gets out of its factories. */
const EXTRA_SHIFTS = 1.8;

/** The part of its stores that a nation sends each day to allies who are at war without it. */
const AID_PER_DAY = 0.004;

/** Allies who stay out of a war send equipment to those who are in it. */
function aid(sim: Sim, days: number): void {
  for (const faction of sim.state.factions) {
    const inWar = sim.state.wars.filter((w) => !w.goals.some((g) => g.kind === 'civil' || g.kind === 'free'));
    const fighting = faction.members.filter((id) => inWar.some((w) => w.members.some((m) => m.nation === id && !m.beaten)));
    if (fighting.length === 0) continue;
    for (const id of faction.members) {
      const donor = sim.nation(id);
      if (donor.beaten || sim.fighting(id)) continue;
      // Nobody arms both sides.
      const to = fighting.filter((f) => !sim.atWar(id, f));
      donor.stock.forEach((stored, k) => {
        const sent = stored * Math.min(1, AID_PER_DAY * days);
        if (to.length === 0 || sent <= 0) return;
        donor.stock[k] -= sent;
        for (const f of to) sim.nation(f).stock[k] += sent / to.length;
      });
    }
  }
}

/** Several days of building, making arms, research and training. */
export function economy(sim: Sim, days: number): void {
  const { state, totals } = sim;
  const free = new Float32Array(state.nations.length);
  // In hard times less gets built, traded and made.
  for (const n of sim.living()) free[n.id] = freeFactories(sim, n) * (n.slump > 0 ? 0.7 : 1);
  // Reparations: some of the factories of the beaten work for the winners.
  for (const t of state.treaties) {
    if (t.kind !== 'reparations' || !sim.nation(t.from).alive || !sim.nation(t.to).alive || sim.atWar(t.from, t.to)) continue;
    const paid = Math.min(free[t.from], t.share * totals.civilian[t.from]);
    free[t.from] -= paid;
    free[t.to] += paid;
  }
  const materials = trade(sim, free);
  for (const n of sim.living()) {
    build(sim, n, free[n.id] * BUILD_PER_DAY * days * (1 + traitSum(n, 'building')), days);
    // Factories run extra shifts while an attack is expected.
    const shifts = !sim.fighting(n.id) && sim.threats(n.id).length > 0 ? EXTRA_SHIFTS : 1;
    const output = totals.military[n.id] * MAKE_PER_DAY * days * ECONOMY[n.economy].output * shifts * (1 + traitSum(n, 'output')) * materials[n.id] * (n.slump > 0 ? 0.85 : 1);
    EQUIPMENT.forEach((e, k) => (n.stock[k] += (output * n.lines[k]) / EQUIPMENT_INFO[e].work));
    // Things rust, and old ones are thrown out.
    for (let k = 0; k < n.stock.length; k++) n.stock[k] *= 1 - 0.0004 * days;
    n.fleet += (totals.dockyards[n.id] * 0.02 - n.fleet * 0.00022) * days;
    learn(sim, n, days);
    drill(sim, n, days);
    // Children grow up and take the place of the fallen.
    n.fallen *= 1 - 0.00012 * days;
  }
  aid(sim, days);
}

function build(sim: Sim, nation: Nation, work: number, days: number): void {
  const { state } = sim;
  const most = CREW * BUILD_PER_DAY * days;
  for (const p of nation.projects) {
    if (work <= 0) break;
    const done = Math.min(work, most, p.left);
    p.left -= done;
    work -= done;
  }
  nation.projects = nation.projects.filter((p) => {
    if (state.owner[p.state] !== nation.id) return false;
    if (p.left > 0) return true;
    state[p.kind][p.state] = Math.min(p.kind === 'infrastructure' ? 5 : 250, state[p.kind][p.state] + 1);
    return false;
  });
}

/** Room that a state has left for factories. */
export function roomLeft(sim: Sim, state: number): number {
  const { slots, civilian, military, dockyards } = sim.state;
  return slots[state] - civilian[state] - military[state] - dockyards[state];
}

function learn(sim: Sim, nation: Nation, days: number): void {
  const wealth = 0.8 + 0.45 * Math.min(1, (sim.world.nations[nation.id]?.wealth ?? 35) / 70);
  const factories = sim.totals.civilian[nation.id] + sim.totals.military[nation.id];
  const size = 0.75 + 0.3 * Math.min(1, factories / 60);
  // Those who are behind copy; those who are ahead must invent.
  const gap = sim.year - nation.tech;
  const pace = Math.max(0.2, Math.min(2, wealth * size * (1 + 0.12 * gap) * (1 + traitSum(nation, 'research'))));
  nation.tech += (pace * days) / sim.state.yearLength;
}

/** Trains new divisions and hands them out when there is enough equipment. */
function drill(sim: Sim, nation: Nation, days: number): void {
  if (nation.training.length === 0) return;
  const speed = sim.fighting(nation.id) || sim.threats(nation.id).length > 0 ? 1.5 : 1;
  const waiting = [];
  for (const unit of nation.training) {
    unit.days -= days * speed;
    const kind = DIVISIONS[unit.kind];
    const share = Math.min(1, ...kind.needs.map((need, k) => (need > 0 ? nation.stock[k] / need : 1)));
    if (unit.days > 0 || share < 0.7) {
      waiting.push(unit);
      continue;
    }
    const where = muster(sim, nation);
    if (where === NONE) continue;
    kind.needs.forEach((need, k) => (nation.stock[k] = Math.max(0, nation.stock[k] - need * share)));
    sim.addDivision(nation.id, unit.kind, where, share, unit.kind === 0 ? 0 : 0.2);
  }
  nation.training = waiting;
}

/** Where new divisions gather: the seat of government, or the largest city that is still free. */
export function muster(sim: Sim, nation: Nation): number {
  const seat = sim.seatProvince(nation);
  if (seat !== NONE && sim.state.controller[seat] === nation.id) return seat;
  let best: number = NONE;
  for (const s of sim.statesOf[nation.id]) {
    const { key } = sim.map.states[s];
    if (sim.state.controller[key] === nation.id && (best === NONE || sim.map.points[key] > sim.map.points[best])) best = key;
  }
  return best;
}

/** Once a month: births, repairs, more room for industry and more mining as the years go by. */
export function growth(sim: Sim, days: number): void {
  const { state } = sim;
  const { year } = sim;
  const step = days / state.yearLength;
  const people = at(PEOPLE, year + step) / at(PEOPLE, year);
  for (let s = 0; s < state.population.length; s++) {
    if (state.owner[s] === NONE) continue;
    state.population[s] *= 1 + (people - 1) * (1 - state.damage[s]) - state.damage[s] * 0.004;
    state.damage[s] = Math.max(0, state.damage[s] - 0.03);
  }
}

/** Once a year: room for more factories, and deeper mines. */
export function newYear(sim: Sim, start: { slots: Uint8Array; resources: Uint16Array }): void {
  const { state } = sim;
  const { year } = sim;
  const room = Math.max(1, at(FACTORIES, year) / at(FACTORIES, state.startYear));
  const mines = at(MINED, year) / at(MINED, state.startYear);
  for (let s = 0; s < state.slots.length; s++) state.slots[s] = Math.min(250, Math.round(start.slots[s] * room));
  for (let i = 0; i < state.resources.length; i++) state.resources[i] = Math.round(start.resources[i] * mines);
}
