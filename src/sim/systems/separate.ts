import { COLLECTIVIST, LIBERAL, NATIONALIST } from '../../content/ideologies.ts';
import { NONE, type Nation, type Sim, type War } from '../world.ts';
import { agree, subjectsOf } from './diplomacy.ts';
import { isAllianceWar, isInner } from './aims.ts';
import { endWar, lostShare, pay, some, stateValue, tidy } from './peace.ts';
import { bigNation } from './politics.ts';
import { endurance, memberOf, strike } from './war.ts';

/** Years of war before anyone gets out on its own. */
const STAY_YEARS = 0.2;
/** How much has to weigh on a nation before it thinks of leaving, and how likely it then is every ten days. */
const [ENOUGH, EAGER] = [0.35, 0.12];
/** The part of its occupied land that a nation gives up to get out, and how long it is then left in peace. */
const [CEDED, TRUCE_YEARS] = [0.5, 5];

/** The part of its people that a nation will see fall in one war before they have had enough. */
const DEAD_BORNE = 0.006;
/** War support under which a government cannot go on: in a war abroad, and in one against its own rebels, where more is at stake at home. */
export const [LOW_SUPPORT, LOW_AT_HOME] = [0.4, 0.52];
/** How likely a government that cannot go on is to let its rebels have their way, every ten days. */
const LET_GO = 0.15;

/**
 * What makes those who only came to help go home, with ENOUGH as the measure: years at war, their dead next to what
 * their people would bear in a war of their own, and a friend who has given up already.
 */
const [HELP_YEARS, HELP_DEAD, FRIEND_FELL] = [0.7, 0.3, 1.2];
/** Years before a helper goes home, how much less it thinks of leaving when its side is winning, and how much less in an alliance war. */
const [HELP_FIRST, WINNING, SWORN] = [0.1, 0.4, 0.25];
/** How likely a helper who has had enough is to go home, every ten days. */
const HELP_EAGER = 0.25;
/** What those it fought beside think of a helper that goes home. */
const WENT_HOME = -4;
/** Years that helpers and their enemies leave each other in peace. */
export const HELP_TRUCE = 2;

export type Weariness = 'losses' | 'support';

/** The dead of a nation in a war, next to what its people will bear: above 1 they have had enough. */
export function bled(sim: Sim, war: War, nation: number): number {
  const member = memberOf(war, nation);
  if (!member) return 0;
  const n = sim.nation(nation);
  // Free people count their dead sooner than those who are not asked, and everyone bears more to defend the home.
  const will = n.ideology === LIBERAL ? 0.7 : n.ideology === COLLECTIVIST || n.ideology === NATIONALIST ? 1.4 : 1;
  return member.deaths / Math.max(1, DEAD_BORNE * will * (member.attacker ? 1 : 1.5) * sim.totals.people[nation]);
}

/** Why the people of a nation will not carry on with a war, or null while they will. */
export function sickOfWar(sim: Sim, war: War, nation: number): Weariness | null {
  if (!memberOf(war, nation)) return null;
  if (bled(sim, war, nation) > 1) return 'losses';
  const inner = isInner(war);
  return sim.nation(nation).warSupport < (inner ? LOW_AT_HOME : LOW_SUPPORT) ? 'support' : null;
}

export const BECAUSE: Record<Weariness, string> = { losses: 'whose people will bear no more losses', support: 'where support for the war has collapsed' };

/** The states of a nation that the other side of a war runs. */
const occupied = (sim: Sim, war: War, n: Nation, attacker: boolean) =>
  sim.statesOf[n.id].filter((s) => memberOf(war, sim.holder(s))?.attacker === !attacker);

/** The part of its victory points that a side has lost, and its strength. */
function balance(sim: Sim, war: War, attacker: boolean) {
  let [lost, points, might] = [0, 0, 0.5];
  for (const m of war.members) {
    if (m.attacker !== attacker) continue;
    lost += sim.totals.lost[m.nation];
    points += sim.totals.points[m.nation];
    if (!m.beaten) might += sim.might(m.nation);
  }
  return { lost: lost / Math.max(1, points), might };
}

/**
 * How much a nation that only came to help its friends wants to go home, on the same scale as `wantsOut`. It has far less
 * patience than those whose war it is, least of all when many of its people die. Alliances at war with each other hold
 * together much longer. Zero for everyone the war is about.
 */
export function helperTired(sim: Sim, war: War, nation: number): number {
  const { state } = sim;
  const member = memberOf(war, nation);
  if (!member || member.beaten || isInner(war) || sim.nation(nation).overlord !== NONE) return 0;
  const about = new Set([war.attacker, war.defender, ...war.goals.flatMap((g) => [g.by, g.target])]);
  if (about.has(nation)) return 0;
  const years = (state.day - (member.since ?? war.since)) / state.yearLength;
  if (years < HELP_FIRST) return 0;
  const friends = war.members.filter((m) => m.attacker === member.attacker && about.has(m.nation));
  const fell = friends.every((m) => m.beaten);
  const winning = balance(sim, war, !member.attacker).lost - balance(sim, war, member.attacker).lost > 0.1;
  const load = years / HELP_YEARS + bled(sim, war, nation) / HELP_DEAD + (fell ? FRIEND_FELL : 0);
  return ENOUGH * load * (winning ? WINNING : 1) * (isAllianceWar(war) ? SWORN : 1);
}

/** Helpers who have had enough go home together, with what they came with. Nobody may call them back. */
export function goHome(sim: Sim, war: War, helpers: number[]): void {
  const leaving = new Set(helpers.flatMap((id) => [id, ...subjectsOf(sim, id).map((s) => s.id)]).filter((id) => memberOf(war, id) && id !== war.attacker && id !== war.defender));
  const { attacker } = memberOf(war, helpers[0])!;
  const fell = war.members.filter((m) => m.attacker === attacker && !leaving.has(m.nation)).every((m) => m.beaten);
  const enemies = war.members.filter((m) => m.attacker !== attacker);
  strike(war, (id) => leaving.has(id));
  war.goals = war.goals.filter((g) => !leaving.has(g.by) && !leaving.has(g.target));
  sim.refresh();
  for (const id of leaving) {
    if (!war.asked.includes(id)) war.asked.push(id);
    for (const e of enemies) agree(sim, 'truce', id, e.nation, HELP_TRUCE);
  }
  for (const m of war.members) if (m.attacker === attacker) for (const id of helpers) sim.remember(m.nation, id, WENT_HOME);
  tidy(sim);
  sim.count();
  const names = helpers.map((id) => sim.nation(id).name);
  const lead = sim.nation(attacker ? war.attacker : war.defender);
  const why = fell ? `now that ${lead.name} has surrendered` : isAllianceWar(war) ? 'worn out by the war' : `tired of a war that is not ${helpers.length === 1 ? 'its' : 'their'} own`;
  sim.record('diplomacy', helpers.some((id) => bigNation(sim, sim.nation(id))) ? 2 : 1, names.length === 1 ? `${names[0]} goes home from the ${war.name}, ${why}.` : `${some(names, 'nations')} go home from the ${war.name}, ${why}.`,
    [...helpers.slice(0, 4), lead.id], sim.capitalState(sim.nation(helpers[0])));
}

/** Every ten days: helpers who have had enough go home. One whose own land is occupied has to pay for its peace. */
function helpersLeave(sim: Sim, war: War): void {
  const going = [true, false].map((): number[] => []);
  for (const m of [...war.members]) {
    const wish = helperTired(sim, war, m.nation);
    if (wish < ENOUGH || !sim.rng.chance(Math.min(0.6, (HELP_EAGER * wish) / ENOUGH))) continue;
    if (occupied(sim, war, sim.nation(m.nation), m.attacker).length === 0) going[m.attacker ? 0 : 1].push(m.nation);
    else if (memberOf(war, m.nation)) separatePeace(sim, war, m.nation);
  }
  for (const helpers of going) if (helpers.length > 0) goHome(sim, war, helpers);
}

/**
 * How much a nation wants out of a war: its own land lost, a war-weary people, a side that is losing or outmatched,
 * too many dead or too little support for it at home.
 * Zero for those who have to stay: the two who lead the sides, subjects, the beaten, and both ends of a civil war or rising.
 */
export function wantsOut(sim: Sim, war: War, nation: number): number {
  const member = memberOf(war, nation);
  const n = sim.nation(nation);
  if (!member || member.beaten || !n.alive || n.overlord !== NONE || nation === war.attacker || nation === war.defender) return 0;
  if (isInner(war) || war.goals.some((g) => g.kind === 'alliance' && (g.by === nation || g.target === nation))) return 0;
  // There has to be something left to fight about.
  if (!war.goals.some((g) => g.by !== nation && g.target !== nation)) return 0;
  const [us, them] = [balance(sim, war, member.attacker), balance(sim, war, !member.attacker)];
  const own = lostShare(sim, n, (s) => memberOf(war, sim.holder(s))?.attacker === !member.attacker);
  const losing = us.lost - them.lost;
  // A government cannot fight on against its own people, however the war goes.
  const home = sickOfWar(sim, war, nation) ? 1.5 * ENOUGH : 0;
  // Otherwise nobody walks away from a war that is going its way.
  if (own < 0.1 && losing <= 0.02 && n.exhaustion < 0.25) return home;
  const wish = own / endurance(sim, n) + 0.6 * n.exhaustion + Math.max(0, losing) + 0.15 * Math.max(0, Math.log(them.might / us.might));
  return Math.max(home, wish * (isAllianceWar(war) ? 0.5 : 1));
}

/** A nation and its subjects make their own peace. The others fight on. */
export function separatePeace(sim: Sim, war: War, nation: number): void {
  const member = memberOf(war, nation)!;
  const n = sim.nation(nation);
  const enemies = war.members.filter((m) => m.attacker !== member.attacker);
  const lead = sim.nation(member.attacker ? war.defender : war.attacker);
  const why = sickOfWar(sim, war, nation);

  // It gives up part of what it has already lost, and never the state it is ruled from.
  const home = sim.capitalState(n);
  const held = occupied(sim, war, n, member.attacker).filter((s) => s !== home)
    .sort((a, b) => stateValue(sim, b) - stateValue(sim, a) || a - b);
  let budget = CEDED * held.reduce((sum, s) => sum + stateValue(sim, s), 0);
  const ceded = new Map<number, number[]>();
  for (const s of held) {
    if (ceded.size > 0 && stateValue(sim, s) > budget) continue;
    budget -= stateValue(sim, s);
    const to = sim.holder(s);
    ceded.set(to, [...(ceded.get(to) ?? []), s]);
  }

  const leaving = new Set([nation, ...subjectsOf(sim, nation).map((s) => s.id)].filter((id) => memberOf(war, id) && id !== war.attacker && id !== war.defender));
  strike(war, (id) => leaving.has(id));
  war.goals = war.goals.filter((g) => !leaving.has(g.by) && !leaving.has(g.target));
  sim.refresh();
  for (const id of leaving) {
    // Nobody calls it back in.
    if (!war.asked.includes(id)) war.asked.push(id);
    for (const e of enemies) agree(sim, 'truce', id, e.nation, TRUCE_YEARS);
  }

  const terms: string[] = [];
  for (const [to, states] of ceded) {
    for (const s of states) {
      sim.remember(nation, to, -6);
      sim.setOwner(s, to);
    }
    terms.push(`${sim.nation(to).name} takes ${some(states.map((s) => sim.world.states[s].name))}.`);
  }
  // Those who go home only because their people want it, with nothing lost, owe nothing.
  const beaten = !why || lostShare(sim, n, (s) => enemies.some((e) => e.nation === sim.holder(s))) > 0;
  if (ceded.size === 0 && beaten) pay(sim, n, lead.id, false, terms);
  // Those left behind do not forget it.
  for (const m of war.members) if (m.attacker === member.attacker) sim.remember(m.nation, nation, -15);
  tidy(sim);
  sim.count();
  sim.record('diplomacy', bigNation(sim, n) ? 2 : 1, `${n.name}${why ? `, ${BECAUSE[why]},` : ''} makes a separate peace and leaves the ${war.name}.${terms.length > 0 ? ` ${terms.join(' ')}` : ''}`,
    [nation, lead.id], sim.capitalState(n));
}

/** A government whose people will not fight its rebels any longer lets the rebellion have its way. */
export function giveUp(sim: Sim, war: War): boolean {
  const goal = war.goals.find((g) => g.kind === 'civil' || g.kind === 'free');
  if (!goal || memberOf(war, goal.by)?.beaten !== false || memberOf(war, goal.target)?.beaten !== false) return false;
  const why = sickOfWar(sim, war, goal.target);
  if (!why) return false;
  const [old, rebels] = [sim.nation(goal.target), sim.nation(goal.by)];
  const does = goal.kind === 'free' ? `lets ${rebels.name} go` : `gives up the fight against ${rebels.name}`;
  sim.record('diplomacy', bigNation(sim, old) ? 2 : 1, `${old.name}, ${BECAUSE[why]}, ${does}.`, [old.id, rebels.id], sim.capitalState(old));
  // A rising wins its freedom; a civil war leaves the land split.
  endWar(sim, war, goal.kind === 'free' ? 'attacker' : null, false);
  return true;
}

/** Every ten days: those who have had enough get out while the war goes on. At most one for each war at a time. */
export function separatePeaces(sim: Sim): void {
  const { state, rng } = sim;
  for (const war of [...state.wars]) {
    if (!state.wars.includes(war)) continue;
    helpersLeave(sim, war);
    if ((state.day - war.since) / state.yearLength < STAY_YEARS) continue;
    if (isInner(war)) {
      if (rng.chance(LET_GO)) giveUp(sim, war);
      continue;
    }
    for (const m of war.members) {
      const wish = wantsOut(sim, war, m.nation);
      if (wish < ENOUGH || !rng.chance(Math.min(0.6, EAGER * wish / ENOUGH))) continue;
      separatePeace(sim, war, m.nation);
      break;
    }
  }
}
