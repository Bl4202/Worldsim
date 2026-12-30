import { IDEOLOGY_INFO, LIBERAL } from '../../content/ideologies.ts';
import { distanceKm } from '../map.ts';
import { type Goal, type Member, NONE, type Nation, type Sim, type War } from '../world.ts';
import { agree, leaveFaction, opinion, release, sign, subdue, subjectsOf } from './diplomacy.ts';
import { halt } from './movement.ts';
import { bigNation, leaderTitle, takeOver } from './politics.ts';
import { farCorner, revive, split } from './unrest.ts';
import { enemiesOf, occupy, sameSide } from './war.ts';

const TRUCE_YEARS = 5;

/** What a state is worth at the peace table. */
export function stateValue(sim: Sim, s: number): number {
  const { state, map } = sim;
  return 1.5 + map.states[s].points + state.civilian[s] + state.military[s] + 0.8 * state.dockyards[s] + state.population[s] / 2.5e6;
}

const names = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);
const some = (list: string[]) => (list.length > 3 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} other states` : names(list));

/**
 * Ends a war. The winners decide what happens to those who surrendered, which is everyone with `total`. From the rest they
 * get only what they hold and went to war for. Without a winner, everything stays as it was.
 */
export function endWar(sim: Sim, war: War, winner: 'attacker' | 'defender' | null, total: boolean): void {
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

  if (inner) settleCivilWar(sim, inner, winner, terms);
  else if (breakaway) settleRising(sim, breakaway, winner === 'defender', terms);
  else if (winner !== null) settle(sim, war, winners, losers, total, terms);

  for (const a of war.members) {
    for (const b of war.members) if (a.attacker && !b.attacker) agree(sim, 'truce', a.nation, b.nation, TRUCE_YEARS);
    const n = sim.nation(a.nation);
    if (!sim.warsOf(n.id).some((w) => w.members.some((m) => m.nation === n.id && m.beaten))) n.beaten = false;
    if (winner !== null && !a.beaten && a.attacker === (winner === 'attacker')) n.stability = Math.min(1, n.stability + 0.05);
  }
  tidy(sim);
  for (const m of war.members) if (sim.nation(m.nation).alive && sim.statesOf[m.nation].length === 0) die(sim, sim.nation(m.nation), null);
  sim.refresh();
  sim.count();

  const deaths = war.members.reduce((sum, m) => sum + m.deaths, 0);
  const days = state.day - war.since;
  const [weeks, months, years] = [days / 7, days / 30.4, days / state.yearLength].map(Math.round);
  const lasted = weeks < 2 ? 'a few days' : weeks < 9 ? `${weeks} weeks` : months < 20 ? `${months} months` : `${years} years`;
  const end = winner === null ? 'ends without a winner' : `ends in victory for ${sim.nation(winner === 'attacker' ? war.attacker : war.defender).name}`;
  const big = war.members.length > 4 || war.members.some((m) => bigNation(sim, sim.nation(m.nation)));
  sim.record('peace', big ? 2 : 1, `The ${war.name} ${end} after ${lasted} and ${countPeople(deaths)} deaths.${terms.length > 0 ? ` ${terms.slice(0, 5).join(' ')}` : ''}`,
    [war.attacker, war.defender, ...war.members.map((m) => m.nation).filter((n) => n !== war.attacker && n !== war.defender)]);
}

const countPeople = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 1000 ? `${Math.round(n / 1000)},000` : String(Math.round(n)));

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

/**
 * The peace conference. Whoever surrendered has to take what comes; from the others the winners get only what they hold,
 * and what they went to war for. Each winner spends what it earned on land, and the first of them decides about the rest.
 */
function settle(sim: Sim, war: War, winners: Member[], losing: Member[], total: boolean, terms: string[]): void {
  const { state, map, rng } = sim;
  const losers = losing.map((m) => m.nation);
  const crushed = new Set(losing.filter((m) => total || m.beaten).map((m) => m.nation));
  const defending = winners[0]?.attacker === false;
  const held = (s: number) => winners.some((w) => w.nation === sim.holder(s));
  const land = losers.flatMap((n) => sim.statesOf[n]);
  /** The land that can change hands. */
  const free = new Set(land.filter((s) => crushed.has(state.owner[s]) || held(s)));
  const worth = [...free].reduce((sum, s) => sum + stateValue(sim, s), 0);
  const score = winners.reduce((sum, w) => sum + w.score + 1, 0);
  const taken = new Map<number, number[]>();
  const give = (s: number, to: number) => {
    free.delete(s);
    sim.nation(to).menace += (state.home[s] === to ? 0.1 : 1) * 0.012 * stateValue(sim, s) ** 0.8;
    sim.remember(state.owner[s], to, -6);
    sim.setOwner(s, to);
    taken.set(to, [...(taken.get(to) ?? []), s]);
  };
  // Everyone gets back the land where its own people live.
  for (const s of land) if (free.has(s) && winners.some((w) => w.nation === state.home[s])) give(s, state.home[s]);
  // Then what the war was about.
  for (const g of war.goals) {
    const loser = sim.nation(g.target);
    if (!winners.some((w) => w.nation === g.by) || !losers.includes(loser.id)) continue;
    if (g.kind === 'claim' || g.kind === 'conquer' || g.kind === 'border') {
      for (const s of g.states) if (free.has(s)) give(s, g.by);
    } else if (g.kind === 'liberate') {
      const states = g.states.filter((s) => state.owner[s] === loser.id);
      for (const s of states) free.delete(s);
      letGo(sim, loser, states, g.by, terms);
    } else if (loser.overlord === NONE && sim.statesOf[loser.id].length > 0) {
      const broken = crushed.has(loser.id) || lostShare(sim, loser, held) > 0.3;
      if (g.kind === 'puppet' && broken) makeSubject(sim, g.by, loser, terms);
      else if (g.kind === 'topple') topple(sim, g.by, loser, terms);
      else {
        pay(sim, loser, g.by, crushed.has(loser.id), terms);
        disarm(sim, loser, g.by, terms);
      }
    }
  }
  // A short war for a strip of land or for someone's freedom asks for nothing more, unless the enemy has collapsed.
  const greedy = crushed.size > 0 || !war.goals.every((g) => g.kind === 'border' || g.kind === 'liberate' || g.kind === 'humble');
  const order = winners.filter((w) => sim.nation(w.nation).overlord === NONE).sort((a, b) => b.score - a.score || a.nation - b.nation);
  if (greedy) {
    for (const w of order) {
      const us = sim.nation(w.nation);
      let size = 0;
      for (const s of sim.statesOf[us.id]) size += stateValue(sim, s);
      // Even the greediest cannot swallow more than it can digest, and those who were attacked mostly want their peace.
      const appetite = (0.12 + 0.88 * IDEOLOGY_INFO[us.ideology].greed) * (defending ? 0.6 : 1);
      let budget = Math.min(((w.score + 1) / score) * worth * appetite, 10 + 0.5 * size) - (taken.get(us.id) ?? []).reduce((sum, s) => sum + 0.5 * stateValue(sim, s), 0);
      for (;;) {
        let best = -1;
        let most = 0;
        for (const s of free) {
          const value = stateValue(sim, s);
          if (value > budget) continue;
          const place = map.states[s];
          const touches = place.neighbors.filter((t) => state.owner[t] === us.id).length;
          const across = touches === 0 && place.coastal && place.overseas.some((t) => state.owner[t] === us.id);
          if (touches === 0 && !across) continue;
          const wish = (touches > 0 ? 1 + 0.25 * touches : 0.45) * (4 + value) * (sim.holder(s) === us.id ? 1.6 : 1) * (state.home[s] === state.owner[s] ? 1 : 1.2);
          if (wish > most) [best, most] = [s, wish];
        }
        if (best < 0) break;
        budget -= stateValue(sim, best);
        give(best, us.id);
      }
    }
  }
  // The first of the winners decides what becomes of the rest.
  const [first] = order;
  if (first) {
    const us = sim.nation(first.nation);
    for (const id of losers) {
      const loser = sim.nation(id);
      if (!loser.alive || loser.overlord !== NONE || sim.statesOf[id].length === 0 || opinion(sim, us.id, id) > 20) continue;
      if (crushed.has(id)) dictate(sim, us, loser, defending, terms);
      else if (rng.chance(defending ? 0.6 : greedy ? 0.25 : 0)) pay(sim, loser, us.id, false, terms);
    }
  }
  // Peoples without a nation of their own get one back from those who surrendered.
  const lost = [...free].filter((s) => crushed.has(state.owner[s]) && state.home[s] !== state.owner[s] && !sim.nation(state.home[s]).alive);
  if (lost.length > 0 && first) letGo(sim, null, lost, first.nation, terms);

  for (const [to, states] of taken) terms.unshift(`${sim.nation(to).name} takes ${some(states.map((s) => sim.world.states[s].name))}.`);
  for (const id of losers) if (sim.nation(id).alive && sim.statesOf[id].length === 0) die(sim, sim.nation(id), winners[0].nation);
}

/** The part of its victory points that a nation has lost, by who holds its states. */
function lostShare(sim: Sim, n: Nation, held: (s: number) => boolean): number {
  let [lost, all] = [0, 0];
  for (const s of sim.statesOf[n.id]) {
    const { points } = sim.map.states[s];
    all += points;
    if (held(s)) lost += points;
  }
  return all > 0 ? lost / all : 0;
}

/** What happens to a nation that surrendered and keeps some of its land: a master, a new government, or only a bill. */
function dictate(sim: Sim, us: Nation, loser: Nation, defending: boolean, terms: string[]): void {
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

function pay(sim: Sim, loser: Nation, to: number, full: boolean, terms: string[]): void {
  if (loser.overlord !== NONE || sim.treaty('reparations', loser.id)?.to === to) return;
  sign(sim, 'reparations', loser.id, to, PAY_YEARS, full ? FULL_PAY : SMALL_PAY);
  terms.push(`${loser.name} pays reparations to ${sim.nation(to).name} for ${PAY_YEARS} years.`);
}

function disarm(sim: Sim, loser: Nation, to: number, terms: string[]): void {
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
function letGo(sim: Sim, from: Nation | null, states: number[], by: number, terms: string[]): void {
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

function makeSubject(sim: Sim, by: number, loser: Nation, terms: string[]): void {
  subdue(sim, by, loser.id);
  if (loser.ideology !== sim.nation(by).ideology) takeOver(sim, loser, sim.nation(by).ideology, false);
  leaveWars(sim, loser.id);
  terms.push(`${loser.name} becomes a subject of ${sim.nation(by).name}.`);
}

function topple(sim: Sim, by: number, loser: Nation, terms: string[]): void {
  if (loser.ideology === sim.nation(by).ideology) return;
  takeOver(sim, loser, sim.nation(by).ideology, true);
  sim.remember(loser.id, by, 45);
  terms.push(`${loser.name} gets a new government under ${leaderTitle(loser)} ${loser.leader.name}.`);
}

/** Takes a nation out of every war that still goes on. */
export function leaveWars(sim: Sim, nation: number): void {
  for (const w of sim.state.wars) {
    w.members = w.members.filter((m) => m.nation !== nation);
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
