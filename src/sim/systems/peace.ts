import { IDEOLOGY_INFO, LIBERAL } from '../../content/ideologies.ts';
import { distanceKm } from '../map.ts';
import { type Conference, type Goal, NONE, type Nation, type Sim, type War, type Member } from '../world.ts';
import { archive, finishConference, openConference } from './conference.ts';
import { agree, leaveFaction, release, sign, subdue, subjectsOf } from './diplomacy.ts';
import { halt } from './movement.ts';
import { bigNation, leaderTitle, takeOver } from './politics.ts';
import { farCorner, revive, split } from './unrest.ts';
import { HELP_TRUCE } from './separate.ts';
import { enemiesOf, occupy, sameSide, strike } from './war.ts';

const TRUCE_YEARS = 5;

/** What a state is worth at the peace table. */
export function stateValue(sim: Sim, s: number): number {
  const { state, map } = sim;
  return 1.5 + map.states[s].points + state.civilian[s] + state.military[s] + 0.8 * state.dockyards[s] + state.population[s] / 2.5e6;
}

const names = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);
export const some = (list: string[], what = 'states') => (list.length > 3 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} other ${what}` : names(list));

/**
 * Ends a war. The winners decide what happens to those who surrendered, which is everyone with `total`. From the rest they
 * get only what they hold and went to war for. Without a winner, everything stays as it was. A war that ended because a
 * side was worn out has `offered`: land that the losers give up although nobody holds it. With `aims`, the winners settle
 * for what they went to war for and ask for nothing else.
 */
export function endWar(sim: Sim, war: War, winner: 'attacker' | 'defender' | null, total: boolean, settled: { offered?: number[]; aims?: boolean } = {}): void {
  const { state } = sim;
  if (!state.wars.includes(war)) return;
  const winners = war.members.filter((m) => winner !== null && m.attacker === (winner === 'attacker') && sim.nation(m.nation).alive);
  const losers = war.members.filter((m) => winner !== null && m.attacker !== (winner === 'attacker') && sim.nation(m.nation).alive);
  const terms: string[] = [];
  const inner = war.goals.find((g) => g.kind === 'civil');
  const breakaway = war.goals.find((g) => g.kind === 'free');
  // From here on nobody fights in this war, so that land can be handed over.
  state.wars = state.wars.filter((w) => w !== war);
  sim.refresh();

  if (!inner) remember(sim, war, winners, losers, breakaway !== undefined);
  if (inner) settleCivilWar(sim, inner, winner, terms);
  else if (breakaway) settleRising(sim, breakaway, winner === 'defender', terms);
  // The conference notes who holds what before the armies go home.
  const conference = !inner && !breakaway && winner !== null ? openConference(sim, war, winner, winners, losers, total, settled.offered, settled.aims) : null;

  // Those who only came to help have less to settle with each other.
  const helped = ({ nation }: Member) => nation !== war.attacker && nation !== war.defender && !war.goals.some((g) => g.by === nation || g.target === nation);
  for (const a of war.members) {
    for (const b of war.members) if (a.attacker && !b.attacker) agree(sim, 'truce', a.nation, b.nation, settled.aims && helped(a) && helped(b) ? HELP_TRUCE : TRUCE_YEARS);
    const n = sim.nation(a.nation);
    if (!sim.warsOf(n.id).some((w) => w.members.some((m) => m.nation === n.id && m.beaten))) n.beaten = false;
    if (winner !== null && !a.beaten && a.attacker === (winner === 'attacker')) n.stability = Math.min(1, n.stability + 0.05);
  }
  tidy(sim);
  if (!conference) closePeace(sim, war, winner, terms, null);
  else if (!conference.watched) finishConference(sim, conference);
  else {
    state.conferences.push(conference);
    sim.refresh();
    sim.count();
    const side = sim.nation(winner === 'attacker' ? war.attacker : war.defender).name;
    sim.record('diplomacy', 1, `Peace talks begin to end the ${war.name}, which ${side}’s side has won.`, [war.attacker, war.defender]);
  }
}

/** What is left to do when the peace is made: the end of nations without land, and a line in the history. */
export function closePeace(sim: Sim, war: War, winner: 'attacker' | 'defender' | null, terms: string[], conference: Conference | null): void {
  const { state } = sim;
  const victor = sim.nation(winner === 'defender' ? war.defender : war.attacker);
  for (const m of war.members) if (sim.nation(m.nation).alive && sim.statesOf[m.nation].length === 0) die(sim, sim.nation(m.nation), winner !== null && m.attacker !== (winner === 'attacker') ? victor.id : null);
  sim.refresh();
  sim.count();

  const deaths = war.members.reduce((sum, m) => sum + m.deaths, 0) + (war.gone?.[0] ?? 0) + (war.gone?.[1] ?? 0);
  const days = state.day - war.since;
  const [weeks, months, years] = [days / 7, days / 30.4, days / state.yearLength].map(Math.round);
  const lasted = weeks < 2 ? 'a few days' : weeks < 9 ? `${weeks} weeks` : months < 20 ? `${months} months` : `${years} years`;
  const end = winner === null ? 'ends without a winner' : `ends in victory for ${victor.name}`;
  const big = war.members.length > 4 || war.members.some((m) => bigNation(sim, sim.nation(m.nation)));
  sim.record('peace', big ? 2 : 1, `The ${war.name} ${end} after ${lasted} and ${countPeople(deaths)} deaths.${terms.length > 0 ? ` ${terms.slice(0, 5).join(' ')}` : ''}`,
    [war.attacker, war.defender, ...war.members.map((m) => m.nation).filter((n) => n !== war.attacker && n !== war.defender)]);
  archive(sim, war, winner, terms, conference);
}

const countPeople = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 1000 ? `${Math.round(n / 1000)},000` : String(Math.round(n)));

/**
 * A lost war stays with a nation, the more so the more of it was overrun. Victory wipes out an old defeat. A government
 * that loses a rising has lost land, but no war against another people.
 */
function remember(sim: Sim, war: War, winners: Member[], losers: Member[], rising: boolean): void {
  const { points, lost } = sim.totals;
  for (const m of winners) if (!m.beaten) sim.nation(m.nation).defeat = 0;
  for (const m of losers) {
    const share = points[m.nation] > 0 ? Math.min(1, lost[m.nation] / points[m.nation]) : 0;
    const blow = rising ? 0.3 : m.beaten ? 1 : Math.min(1, (m.nation === war.attacker || m.nation === war.defender ? 0.45 : 0.25) + share);
    const n = sim.nation(m.nation);
    n.defeat = Math.max(n.defeat, blow);
  }
}

function settleCivilWar(sim: Sim, goal: Goal, winner: 'attacker' | 'defender' | null, terms: string[]): void {
  const [rebels, old] = [sim.nation(goal.by), sim.nation(goal.target)];
  if (winner === null) {
    rebels.rebelOf = NONE;
    terms.push(`The land stays split between ${old.name} and ${rebels.name}.`);
    return;
  }
  for (const s of [...sim.statesOf[rebels.id]]) sim.setOwner(s, old.id);
  if (winner === 'attacker') {
    // The rebels are the nation now: it keeps its name, but their leader rules it.
    const { leader, ideology } = rebels;
    takeOver(sim, old, ideology, true);
    old.leader = leader;
    terms.push(`${leaderTitle(old)} ${leader.name} now rules ${old.name}.`);
  } else terms.push(`${leaderTitle(old)} ${old.leader.name} stays in power.`);
  for (const d of sim.army(rebels.id)) {
    sim.leaveBattle(d);
    halt(sim, d);
    d.nation = old.id;
  }
  old.stability = Math.max(old.stability, 0.4);
  old.beaten = false;
  die(sim, rebels, null);
}

/** A rising ends in freedom, or the land goes back to where it was. */
function settleRising(sim: Sim, goal: Goal, crushed: boolean, terms: string[]): void {
  const [rebels, old] = [sim.nation(goal.by), sim.nation(goal.target)];
  if (!crushed) {
    terms.push(`${rebels.name} becomes independent.`);
    return;
  }
  if (goal.states.length === 0) {
    makeSubject(sim, old.id, rebels, terms);
    return;
  }
  for (const s of [...sim.statesOf[rebels.id]]) sim.setOwner(s, old.id);
  terms.push(`${old.name} rules the land again.`);
}

/** Years that a beaten nation pays, and keeps only a small army. */
const [PAY_YEARS, SMALL_ARMY_YEARS] = [8, 10];
/** The part of its factories that a beaten nation works for the winner, and one that only gave in. */
const [FULL_PAY, SMALL_PAY] = [0.25, 0.12];

/** The part of its victory points that a nation has lost, by who holds its states. */
export function lostShare(sim: Sim, n: Nation, held: (s: number) => boolean): number {
  let [lost, all] = [0, 0];
  for (const s of sim.statesOf[n.id]) {
    const { points } = sim.map.states[s];
    all += points;
    if (held(s)) lost += points;
  }
  return all > 0 ? lost / all : 0;
}

/** What happens to a nation that surrendered and keeps some of its land: a master, a new government, or only a bill. */
export function dictate(sim: Sim, us: Nation, loser: Nation, defending: boolean, terms: string[]): void {
  const { rng, totals } = sim;
  const { greed, puppets } = IDEOLOGY_INFO[us.ideology];
  if (puppets && totals.people[us.id] > 1.5 * totals.people[loser.id] && rng.chance((defending ? 0.3 : 0.25) + 0.3 * greed)) {
    makeSubject(sim, us.id, loser, terms);
    return;
  }
  if (loser.ideology !== us.ideology && rng.chance(0.35)) topple(sim, us.id, loser, terms);
  // Its foreign lands and subjects may go free, while its own government stays.
  if (rng.chance(us.ideology === LIBERAL ? 0.75 : 0.35)) breakUp(sim, loser, us.id, terms);
  if (rng.chance(defending ? 0.85 : 0.4)) pay(sim, loser, us.id, true, terms);
  if (rng.chance(defending ? 0.5 : 0.25)) disarm(sim, loser, us.id, terms);
}

export function pay(sim: Sim, loser: Nation, to: number, full: boolean, terms: string[]): void {
  if (loser.overlord !== NONE || sim.state.treaties.some((t) => t.kind === 'reparations' && t.from === loser.id && t.to === to)) return;
  if (sign(sim, 'reparations', loser.id, to, PAY_YEARS, full ? FULL_PAY : SMALL_PAY) > 0) terms.push(`${loser.name} pays reparations to ${sim.nation(to).name} for ${PAY_YEARS} years.`);
}

export function disarm(sim: Sim, loser: Nation, to: number, terms: string[]): void {
  if (loser.overlord !== NONE || sim.treaty('disarmed', loser.id)?.to === to) return;
  sign(sim, 'disarmed', loser.id, to, SMALL_ARMY_YEARS);
  terms.push(`${loser.name} may keep only a small army for ${SMALL_ARMY_YEARS} years.`);
}

/** A beaten nation loses its hold over others: its subjects, the foreign peoples in its land, or a far corner of a large one. */
function breakUp(sim: Sim, loser: Nation, by: number, terms: string[]): void {
  const { state } = sim;
  for (const s of subjectsOf(sim, loser.id)) release(sim, s.id, `${s.name} is free from ${loser.name}.`);
  const foreign = sim.statesOf[loser.id].filter((s) => state.home[s] !== loser.id);
  if (foreign.length > 0) letGo(sim, loser, foreign, by, terms);
  else if (sim.statesOf[loser.id].length >= 9 && sim.rng.chance(0.5)) {
    const region = farCorner(sim, loser, Math.round(0.25 * sim.statesOf[loser.id].length));
    if (region.length === 0) return;
    const n = split(sim, loser, region, sim.nation(by).ideology);
    terms.push(`${n.name} breaks away from ${loser.name} as a nation of its own.`);
  }
}

/** Foreign peoples go free: land goes back to the nation it was taken from, and nations that were wiped out return. */
export function letGo(sim: Sim, from: Nation | null, states: number[], by: number, terms: string[]): void {
  const { state } = sim;
  const homes = new Map<number, number[]>();
  for (const s of states) if (state.home[s] !== state.owner[s] && state.home[s] !== NONE) homes.set(state.home[s], [...(homes.get(state.home[s]) ?? []), s]);
  const us = sim.nation(by);
  for (const [home, list] of homes) {
    const n = sim.nation(home);
    if (n.alive) {
      for (const s of list) sim.setOwner(s, home);
      sim.remember(home, by, 30);
      terms.push(`${n.name} gets back ${some(list.map((s) => sim.world.states[s].name))}.`);
      continue;
    }
    if (n.rebelOf !== NONE) continue;
    revive(sim, home, list, us.ideology);
    sim.remember(home, by, 50);
    // Some liberators stay on as masters.
    const guarded = us.overlord === NONE && IDEOLOGY_INFO[us.ideology].puppets && sim.rng.chance(0.4);
    if (guarded) subdue(sim, by, home);
    terms.push(`${n.name} is a nation again${guarded ? `, as a subject of ${us.name}` : ''}.`);
  }
  if (from) sim.remember(from.id, by, -15);
}

export function makeSubject(sim: Sim, by: number, loser: Nation, terms: string[]): void {
  subdue(sim, by, loser.id);
  if (loser.ideology !== sim.nation(by).ideology) takeOver(sim, loser, sim.nation(by).ideology, false);
  leaveWars(sim, loser.id);
  terms.push(`${loser.name} becomes a subject of ${sim.nation(by).name}.`);
}

export function topple(sim: Sim, by: number, loser: Nation, terms: string[]): void {
  if (loser.ideology === sim.nation(by).ideology) return;
  takeOver(sim, loser, sim.nation(by).ideology, true);
  sim.remember(loser.id, by, 45);
  terms.push(`${loser.name} gets a new government under ${leaderTitle(loser)} ${loser.leader.name}.`);
}

/** Takes a nation out of every war that still goes on. */
export function leaveWars(sim: Sim, nation: number): void {
  for (const w of sim.state.wars) {
    strike(w, (id) => id === nation);
    const heir = (attacker: boolean) => w.members.filter((m) => m.attacker === attacker).sort((a, b) => b.score - a.score || a.nation - b.nation)[0]?.nation;
    if (w.attacker === nation) w.attacker = heir(true) ?? w.attacker;
    if (w.defender === nation) w.defender = heir(false) ?? w.defender;
    w.goals = w.goals.filter((g) => g.by !== nation && g.target !== nation);
  }
  sim.nation(nation).beaten = false;
  sim.refresh();
  // A war with nobody left on one side is over.
  for (const w of [...sim.state.wars]) if (![true, false].every((side) => w.members.some((m) => m.attacker === side))) endWar(sim, w, null, false);
}

/** Land goes back to its owners where no war is on, and every army goes home. */
export function tidy(sim: Sim): void {
  const { state, map } = sim;
  const lost = new Map<number, number[]>();
  const rights = new Map<number, Set<number>>();
  for (let p = 0; p < map.land; p++) {
    const owner = state.owner[map.stateOf[p]];
    const holder = state.controller[p];
    if (owner === holder || owner === NONE || sim.atWar(owner, holder)) continue;
    if (!sim.nation(owner).beaten) sim.setController(p, owner);
    else {
      // Only those who fight over a beaten nation may stand on its land.
      let may = rights.get(owner);
      if (!may) rights.set(owner, (may = new Set(enemiesOf(sim, owner))));
      if (!may.has(holder) && !sameSide(sim, owner, holder)) lost.set(owner, [...(lost.get(owner) ?? []), p]);
    }
  }
  for (const [owner, land] of lost) {
    const foes = enemiesOf(sim, owner);
    if (foes.length > 0) occupy(sim, land, new Set(foes), foes[0]);
  }
  for (const d of [...state.divisions.values()]) {
    if (d.battle >= 0) {
      const b = state.battles.find((o) => o.id === d.battle);
      const target = b && b.province !== d.province ? state.controller[b.province] : NONE;
      if (!b || (target !== NONE && !sim.atWar(d.nation, target))) halt(sim, d);
    }
    if (d.province >= map.land ? sim.fighting(d.nation) : sim.isFriend(d.nation, state.controller[d.province])) continue;
    const back = nearestHome(sim, d.nation, d.province);
    halt(sim, d);
    if (back === NONE) sim.removeDivision(d);
    else sim.place(d, back);
  }
}

function nearestHome(sim: Sim, nation: number, from: number): number {
  const { map, state } = sim;
  let best: number = NONE;
  let km = Infinity;
  for (const s of sim.statesOf[nation]) {
    for (const p of map.states[s].provinces) {
      if (state.controller[p] !== nation) continue;
      const d = distanceKm(map.vec, map.radiusKm, from, p);
      if (d < km) [best, km] = [p, d];
    }
  }
  return best;
}

/** The end of a nation. Its people remember it, so it may return. */
export function die(sim: Sim, n: Nation, by: number | null): void {
  if (!n.alive) return;
  n.alive = false;
  for (const d of sim.army(n.id)) sim.removeDivision(d);
  leaveFaction(sim, n.id, true);
  for (const s of subjectsOf(sim, n.id)) release(sim, s.id, `${s.name} is free, because ${n.name} is no more.`);
  n.overlord = NONE;
  n.training = [];
  n.projects = [];
  n.plot = null;
  n.landing = null;
  leaveWars(sim, n.id);
  sim.state.pacts = sim.state.pacts.filter((p) => p.a !== n.id && p.b !== n.id);
  sim.refresh();
  if (n.rebelOf === NONE) sim.record('death', bigNation(sim, n) ? 2 : 1, by === null ? `${n.name} is no more.` : `${n.name} is no more. ${sim.nation(by).name} rules its land.`, by === null ? [n.id] : [n.id, by]);
}
