import { IDEOLOGY_INFO } from '../../content/ideologies.ts';
import { distanceKm } from '../map.ts';
import { type Goal, NONE, type Nation, type Sim, type War } from '../world.ts';
import { agree, leaveFaction, opinion, release, subdue, subjectsOf } from './diplomacy.ts';
import { halt } from './movement.ts';
import { bigNation, leaderTitle, takeOver } from './politics.ts';
import { revive } from './unrest.ts';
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
 * Ends a war. With `total`, the winners decide what happens to the beaten; otherwise they get only what they went to
 * war for and hold. Without a winner, everything stays as it was.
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
  else if (winner !== null) settle(sim, war, winners, losers.map((m) => m.nation), total, terms);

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
  sim.record('peace', big ? 2 : 1, `The ${war.name} ${end} after ${lasted} and ${countPeople(deaths)} deaths.${terms.length > 0 ? ` ${terms.slice(0, 4).join(' ')}` : ''}`,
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

/** The peace conference: each winner spends what it earned in the war on land, subjects or new governments. */
function settle(sim: Sim, war: War, winners: { nation: number; score: number }[], losers: number[], total: boolean, terms: string[]): void {
  const { state, map } = sim;
  const land = losers.flatMap((n) => sim.statesOf[n]);
  const free = new Set(land);
  const worth = land.reduce((sum, s) => sum + stateValue(sim, s), 0);
  const score = winners.reduce((sum, w) => sum + w.score + 1, 0);
  const held = (s: number) => losers.includes(state.owner[s]) && winners.some((w) => w.nation === sim.holder(s));
  const taken = new Map<number, number[]>();
  const give = (s: number, to: number) => {
    free.delete(s);
    sim.nation(to).menace += (state.home[s] === to ? 0.1 : 1) * 0.012 * stateValue(sim, s) ** 0.8;
    const from = state.owner[s];
    sim.remember(from, to, -6);
    sim.setOwner(s, to);
    taken.set(to, [...(taken.get(to) ?? []), s]);
  };
  // Everyone gets back the land where its own people live.
  for (const s of land) {
    const home = state.home[s];
    if (winners.some((w) => w.nation === home) && (total || held(s))) give(s, home);
  }
  // Then what the war was about.
  for (const g of war.goals) {
    if (!winners.some((w) => w.nation === g.by)) continue;
    const loser = sim.nation(g.target);
    if (g.kind === 'claim' || g.kind === 'conquer') {
      for (const s of g.states) if (free.has(s) && (total || held(s))) give(s, g.by);
    } else if (loser.alive && losers.includes(loser.id) && total) {
      if (g.kind === 'puppet' && loser.overlord === NONE) makeSubject(sim, g.by, loser, terms);
      else if (g.kind === 'topple') topple(sim, g.by, loser, terms);
    }
  }
  if (total) {
    for (const w of winners.sort((a, b) => b.score - a.score || a.nation - b.nation)) {
      const us = sim.nation(w.nation);
      if (us.overlord !== NONE) continue;
      const { greed } = IDEOLOGY_INFO[us.ideology];
      let size = 0;
      for (const s of sim.statesOf[us.id]) size += stateValue(sim, s);
      // Even the greediest cannot swallow more than it can digest.
      let budget = Math.min(((w.score + 1) / score) * worth * (0.12 + 0.88 * greed), 10 + 0.5 * size) - (taken.get(us.id) ?? []).reduce((sum, s) => sum + 0.5 * stateValue(sim, s), 0);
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
      // The leader of the winners decides what becomes of the rest.
      for (const id of losers) {
        const loser = sim.nation(id);
        if (!loser.alive || loser.overlord !== NONE || sim.statesOf[id].length === 0) continue;
        const rest = sim.statesOf[id].reduce((sum, s) => sum + stateValue(sim, s), 0);
        if (budget < rest * 0.35 || opinion(sim, us.id, id) > 20) continue;
        if (IDEOLOGY_INFO[us.ideology].puppets && sim.totals.people[us.id] > 1.5 * sim.totals.people[id]) {
          makeSubject(sim, us.id, loser, terms);
          budget -= rest * 0.35;
        } else if (loser.ideology !== us.ideology) {
          topple(sim, us.id, loser, terms);
          budget -= rest * 0.15;
        }
      }
    }
    // Peoples without a nation of their own may get one back.
    const lost = new Map<number, number[]>();
    for (const s of free) {
      const home = state.home[s];
      if (home !== state.owner[s] && !sim.nation(home).alive && sim.nation(home).rebelOf === NONE) lost.set(home, [...(lost.get(home) ?? []), s]);
    }
    for (const [home, states] of lost) {
      revive(sim, home, states, sim.nation(winners[0].nation).ideology);
      terms.push(`${sim.nation(home).name} is a nation again.`);
    }
  }
  for (const [to, states] of taken) terms.unshift(`${sim.nation(to).name} takes ${some(states.map((s) => sim.world.states[s].name))}.`);
  for (const id of losers) if (sim.nation(id).alive && sim.statesOf[id].length === 0) die(sim, sim.nation(id), winners[0].nation);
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
