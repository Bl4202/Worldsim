import { DIVISIONS } from '../content/forces.ts';
import type { NameShape } from '../mapbuild/nameFit.ts';
import { opinion, reasons } from './systems/diplomacy.ts';
import { reserves } from './systems/economy.ts';
import { endurance } from './systems/war.ts';
import { type Conference, type Faction, type HistoryEntry, type Nation, type Pact, type PastWar, type Sim, type Treaty, type War } from './world.ts';
import { moods } from './systems/loyalty.ts';

/** What the map needs many times a second. */
export interface Frame {
  /** Whole days since the start of year 0, and hours of the running day. */
  day: number;
  hour: number;
  /** Every division: UNIT_SIZE numbers each. */
  units: Float32Array<ArrayBuffer>;
  /** Every battle: BATTLE_SIZE numbers each. */
  battles: Float32Array<ArrayBuffer>;
  /** The army that holds each land province, when that has changed. */
  controller: Uint16Array<ArrayBuffer> | null;
}
/** id, nation, kind, province, next province or -1, part of the way done, organisation, strength, what it does. */
export const UNIT_SIZE = 9;
export const [RESTING, MOVING, FIGHTING, RETREATING] = [0, 1, 2, 3];
/** province, a province of the attackers, attacker, defender, odds of the attackers, divisions on each side, days. */
export const BATTLE_SIZE = 8;

/** A nation with everything the panels show about it. */
export interface NationReport extends Omit<Nation, 'training' | 'projects' | 'landing'> {
  /** Divisions by kind, in the order of DIVISIONS, and those in training. */
  divisions: number[];
  recruits: number;
  serving: number;
  reserves: number;
  /** Fighting worth of the army. */
  might: number;
  building: number;
  /** Part of its victory points that an enemy holds, from 0 to 1, and the part at which it gives up. */
  lost: number;
  holds: number;
}

export interface Opinion {
  nation: number;
  /** What the chosen nation thinks of it, and the other way round. */
  ours: number;
  theirs: number;
  reasons: { text: string; value: number }[];
}

/** What the panels and lists need a few times a second. */
export interface Report {
  nations: NationReport[];
  owner: Uint16Array<ArrayBuffer>;
  home: Uint16Array<ArrayBuffer>;
  loyalty: Float32Array<ArrayBuffer>;
  /** Per state: flags into GRIEVANCES. */
  grievances: Uint16Array<ArrayBuffer>;
  damage: Float32Array<ArrayBuffer>;
  population: Float64Array<ArrayBuffer>;
  civilian: Uint8Array<ArrayBuffer>;
  military: Uint8Array<ArrayBuffer>;
  dockyards: Uint8Array<ArrayBuffer>;
  infrastructure: Uint8Array<ArrayBuffer>;
  slots: Uint8Array<ArrayBuffer>;
  resources: Uint16Array<ArrayBuffer>;
  wars: War[];
  factions: Faction[];
  pacts: Pact[];
  treaties: Treaty[];
  tension: number;
  /** Peace conferences that are still going on. */
  conferences: Conference[];
  /** New entries of the history, and wars that ended since the last report. */
  log: HistoryEntry[];
  ended: PastWar[];
  /** New places for the names of nations whose land changed. */
  labels: { nation: number; label: NameShape }[];
  /** How a chosen nation and the others see each other. */
  opinions: { of: number; list: Opinion[] } | null;
}

export function frameOf(sim: Sim): Frame {
  const { state, now } = sim;
  const units = new Float32Array(state.divisions.size * UNIT_SIZE);
  let i = 0;
  for (const d of state.divisions.values()) {
    const moving = d.arrives > 0 && d.path.length > 0;
    units[i++] = d.id;
    units[i++] = d.nation;
    units[i++] = d.kind;
    units[i++] = d.province;
    units[i++] = d.path.length > 0 ? d.path[0] : -1;
    units[i++] = moving ? (now - d.left) / Math.max(1, d.arrives - d.left) : 0;
    units[i++] = d.org / DIVISIONS[d.kind].org;
    units[i++] = d.strength;
    units[i++] = d.retreating ? RETREATING : d.battle >= 0 ? FIGHTING : moving ? MOVING : RESTING;
  }
  const battles = new Float32Array(state.battles.length * BATTLE_SIZE);
  state.battles.forEach((b, k) => {
    const [first, foe] = [state.divisions.get(b.attackers[0]), state.divisions.get(b.defenders[0])];
    const defender = foe?.nation ?? state.controller[b.province];
    battles.set([b.province, first?.province ?? b.province, first?.nation ?? -1, defender, b.odds, b.attackers.length, b.defenders.length, (now - b.since) / state.dayHours], k * BATTLE_SIZE);
  });
  const controller = sim.controllersChanged ? state.controller.slice() : null;
  sim.controllersChanged = false;
  return { day: state.day, hour: state.hour, units, battles, controller };
}

/** `seen` is the number of history entries that were sent before, and `seenWars` the number of past wars. */
export function reportOf(sim: Sim, seen: number, watched: number, labels: Report['labels'], seenWars = 0): Report {
  const { state, totals } = sim;
  const byKind = state.nations.map(() => DIVISIONS.map(() => 0));
  for (const d of state.divisions.values()) byKind[d.nation][d.kind]++;
  const nations = state.nations.map(({ training, projects, landing: _, ...n }): NationReport => ({
    ...n, divisions: byKind[n.id], recruits: training.length, building: projects.length,
    serving: totals.serving[n.id] ?? 0, reserves: n.alive ? reserves(sim, state.nations[n.id]) : 0, might: n.alive ? sim.might(n.id) : 0,
    lost: totals.points[n.id] > 0 ? totals.lost[n.id] / totals.points[n.id] : 0,
    holds: n.alive ? endurance(sim, state.nations[n.id]) : 1,
  }));
  return {
    nations, owner: state.owner.slice(), home: state.home.slice(), loyalty: state.loyalty.slice(), grievances: moods(sim).why, damage: state.damage.slice(), population: state.population.slice(),
    civilian: state.civilian.slice(), military: state.military.slice(), dockyards: state.dockyards.slice(), infrastructure: state.infrastructure.slice(),
    slots: state.slots.slice(), resources: state.resources.slice(), wars: state.wars, factions: state.factions, pacts: state.pacts, treaties: state.treaties, tension: state.tension,
    conferences: state.conferences, log: state.log.slice(seen), ended: state.pastWars.slice(seenWars), labels, opinions: opinionsOf(sim, watched),
  };
}

function opinionsOf(sim: Sim, of: number): Report['opinions'] {
  if (!sim.state.nations[of]?.alive) return null;
  const list = sim.living().filter((n) => n.id !== of).map((n): Opinion => {
    const why = reasons(sim, of, n.id);
    return { nation: n.id, ours: why.reduce((sum, r) => sum + r.value, 0), theirs: opinion(sim, n.id, of), reasons: why };
  });
  return { of, list };
}
