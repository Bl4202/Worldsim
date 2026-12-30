import { IDEOLOGY_INFO } from '../../content/ideologies.ts';
import { type Conference, type Demand, type Member, NONE, type PastWar, type Seat, type Sim, type War } from '../world.ts';
import { greatMembers } from './aims.ts';
import { dissolveFaction, opinion, sign } from './diplomacy.ts';
import { closePeace, dictate, disarm, letGo, lostShare, makeSubject, pay, some, stateValue, tidy, topple } from './peace.ts';

/** What a winner's own war goal costs it, next to other land. */
const GOAL_PRICE = 0.5;
/** The part of the land its army holds that a winner can always afford after a war of attrition. */
const KEPT = 0.5;
/** Years that reparations last, and the most of a beaten nation's factories that may work for one winner. */
const PAY_YEARS = 8;
const [MOST_FULL, MOST_SMALL] = [0.25, 0.12];
/** Fewest points worth asking reparations for. */
const SMALL_CLAIM = 1.5;
/** Days after which a conference that nobody watches any more comes to an end by itself. */
const PATIENCE = 60;
/** No conference goes on for ever. */
const MOST_DEMANDS = 400;

const value = (sim: Sim, s: number) => stateValue(sim, s);

/**
 * Opens the peace conference of a war that ended with a winner. Call it before the armies go home: it notes who holds
 * what. With `total`, every loser has to take what comes; otherwise the winners only get what they hold, and what they
 * went to war for. After a war of attrition the losers may have `offered` more, and then nobody settles for a strip of land.
 * With `aims`, the winners offered peace themselves: they take what the war was about, and every other state goes back.
 */
export function openConference(sim: Sim, war: War, winner: 'attacker' | 'defender', winners: Member[], losing: Member[], total: boolean, offered?: number[], aims = false): Conference {
  const { state } = sim;
  const losers = losing.map((m) => m.nation);
  const crushed = losing.filter((m) => total || m.beaten).map((m) => m.nation);
  const heldBy = (s: number) => {
    const h = sim.holder(s);
    return winners.some((w) => w.nation === h) ? h : NONE;
  };
  const wantedLand = new Set(war.goals.filter((g) => winners.some((w) => w.nation === g.by)).flatMap((g) => g.states));
  const free = losers.flatMap((n) => sim.statesOf[n]).filter((s) => (aims ? heldBy(s) !== NONE && (wantedLand.has(s) || state.home[s] === heldBy(s)) : crushed.includes(state.owner[s]) || heldBy(s) !== NONE || offered?.includes(s)));
  const holders = free.map(heldBy);
  const broken = losers.filter((id) => crushed.includes(id) || lostShare(sim, sim.nation(id), (s) => heldBy(s) !== NONE) > 0.3);
  const worth = free.reduce((sum, s) => sum + value(sim, s), 0);
  const score = winners.reduce((sum, w) => sum + w.score + 1, 0);
  const defending = winner === 'defender';
  // A short war for a strip of land or for someone's freedom asks for nothing more, unless the enemy has collapsed.
  const greedy = !aims && (crushed.length > 0 || offered !== undefined || !war.goals.every((g) => g.kind === 'border' || g.kind === 'liberate' || g.kind === 'humble'));
  const lead = winner === 'attacker' ? war.attacker : war.defender;
  const order = winners.filter((w) => sim.nation(w.nation).overlord === NONE)
    .sort((a, b) => Number(b.nation === lead) - Number(a.nation === lead) || b.score - a.score || a.nation - b.nation);
  const goals = war.goals.map((_, i) => i).filter((i) => winners.some((w) => w.nation === war.goals[i].by) && losers.includes(war.goals[i].target));
  const seats = order.map((w): Seat => {
    const us = sim.nation(w.nation);
    let size = 0;
    for (const s of sim.statesOf[us.id]) size += value(sim, s);
    // Even the greediest cannot swallow more than it can digest, and those who were attacked mostly want their peace.
    const appetite = (0.12 + 0.88 * IDEOLOGY_INFO[us.ideology].greed) * (defending ? 0.6 : 1);
    const budget = greedy ? Math.min(((w.score + 1) / score) * worth * appetite, 10 + 0.5 * size) : 0;
    // What it went to war for, it can always pay for.
    const mine = goals.filter((i) => war.goals[i].by === us.id);
    const wanted = mine.reduce((sum, i) => sum + goalCost(sim, war, i, free, losers, broken), 0);
    const held = offered ? free.reduce((sum, s, k) => sum + (holders[k] === us.id ? value(sim, s) : 0), 0) : 0;
    const points = Math.round(10 * Math.max(budget, wanted, held > 0 ? wanted + KEPT * held : 0)) / 10;
    return { nation: us.id, points, start: points, goal: mine.length > 0, took: 0, done: false, asked: false };
  });
  return {
    war, winner, day: state.day, seats, losers, crushed, broken, decided: aims ? [...losers] : [], free, holders, goals, greedy, defending, demands: [], next: 0,
    watched: state.watchPeace === 'all' || (state.watchPeace === 'big' && war.members.length >= 3),
  };
}

/** What meeting one war goal costs. */
function goalCost(sim: Sim, war: War, i: number, free: number[], losers: number[], broken: number[]): number {
  const g = war.goals[i];
  const rest = () => sim.statesOf[g.target].reduce((sum, s) => sum + value(sim, s), 0);
  switch (g.kind) {
    case 'claim': case 'conquer': case 'border':
      return GOAL_PRICE * g.states.filter((s) => free.includes(s) && losers.includes(sim.state.owner[s])).reduce((sum, s) => sum + value(sim, s), 0);
    case 'liberate': return GOAL_PRICE * 0.25 * g.states.reduce((sum, s) => sum + value(sim, s), 0);
    case 'puppet': return GOAL_PRICE * (broken.includes(g.target) ? 0.35 : 0.1) * rest();
    case 'topple': return GOAL_PRICE * 0.15 * rest();
    case 'alliance': return 0;
    default: return GOAL_PRICE * 0.1 * rest();
  }
}

const open = (sim: Sim, c: Conference, s: number) => c.free.includes(s) && c.losers.includes(sim.state.owner[s]);

/** The next thing that a winner asks for, or null when it wants nothing more. */
function demandOf(sim: Sim, c: Conference, seat: Seat, first: boolean): (Demand & { apply(terms: string[]): void }) | null {
  const { state, map, rng } = sim;
  const us = sim.nation(seat.nation);
  const name = (n: number) => sim.nation(n).name;
  const stateName = (s: number) => sim.world.states[s].name;
  const base = { nation: us.id, target: NONE, states: [] as number[], cost: 0 };

  // Its own people's land comes back to it for nothing.
  const home = c.free.filter((s) => open(sim, c, s) && state.home[s] === us.id);
  if (home.length > 0) {
    return { ...base, kind: 'home', states: home, target: state.owner[home[0]], text: `${us.name} takes back its own people’s land: ${some(home.map(stateName))}.`, apply: () => home.forEach((s) => give(sim, s, us.id)) };
  }

  // Then what it went to war for, at half the price.
  for (const i of c.goals) {
    const g = c.war.goals[i];
    if (g.by !== us.id) continue;
    if (g.kind === 'claim' || g.kind === 'conquer' || g.kind === 'border') {
      const s = g.states.find((t) => open(sim, c, t));
      if (s === undefined) {
        c.goals = c.goals.filter((k) => k !== i);
        continue;
      }
      const cost = Math.min(seat.points, GOAL_PRICE * value(sim, s));
      return { ...base, kind: 'goal', target: state.owner[s], states: [s], cost, text: `${us.name} takes ${stateName(s)} from ${name(state.owner[s])}, as it went to war for.`, apply: () => give(sim, s, us.id) };
    }
    c.goals = c.goals.filter((k) => k !== i);
    if (g.kind === 'alliance') {
      const rival = state.factions.find((f) => f.id === g.alliance?.id);
      // An alliance breaks up when its leader, or most of the nations it stands on, are in no state to refuse.
      const great = rival ? greatMembers(sim, c.war, rival.id) : [];
      if (!rival || !(c.broken.includes(rival.leader) || 2 * great.filter((m) => c.broken.includes(m)).length >= Math.max(1, great.length))) continue;
      return { ...base, kind: 'dissolve', target: rival.leader, text: `${us.name} breaks up the ${rival.name}. Its members go their own ways.`, apply: () => dissolveFaction(sim, rival.id) };
    }
    const loser = sim.nation(g.target);
    const cost = Math.min(seat.points, goalCost(sim, c.war, i, c.free, c.losers, c.broken));
    // The one who leads the losing side signs for everything. Others give up their government only when they are broken.
    const lead = c.winner === 'attacker' ? c.war.defender : c.war.attacker;
    if (g.kind === 'liberate') {
      const states = g.states.filter((s) => state.owner[s] === loser.id);
      if (states.length === 0) continue;
      return { ...base, kind: 'liberate', target: loser.id, states, cost, text: '', apply: (terms) => letGo(sim, loser, states, us.id, terms) };
    }
    if (!loser.alive || loser.overlord !== NONE || sim.statesOf[loser.id].length === 0) continue;
    c.decided.push(loser.id);
    const kind = g.kind === 'puppet' && c.broken.includes(loser.id) ? 'subject' : g.kind === 'topple' && (loser.id === lead || c.broken.includes(loser.id)) ? 'topple' : 'humble';
    return {
      ...base, kind, target: loser.id, cost, text: '',
      apply: (terms) => {
        if (kind === 'subject') makeSubject(sim, us.id, loser, terms);
        else if (kind === 'topple') topple(sim, us.id, loser, terms);
        else {
          pay(sim, loser, us.id, c.crushed.includes(loser.id), terms);
          disarm(sim, loser, us.id, terms);
        }
      },
    };
  }
  if (!c.greedy && !first) return null;

  // Land: what its own army holds, and for the first of the winners also what lies next to it.
  if (c.greedy) {
    let best = -1;
    let most = 0;
    c.free.forEach((s, k) => {
      if (!open(sim, c, s)) return;
      const price = value(sim, s);
      if (price > seat.points) return;
      const ours = c.holders[k] === us.id;
      const place = map.states[s];
      const touches = place.neighbors.filter((t) => state.owner[t] === us.id).length;
      const across = touches === 0 && place.coastal && place.overseas.some((t) => state.owner[t] === us.id);
      if (!ours && (!first || (touches === 0 && !across))) return;
      const wish = (touches > 0 ? 1 + 0.25 * touches : 0.45) * (4 + price) * (ours ? 1.6 : 1) * (state.home[s] === state.owner[s] ? 1 : 1.2);
      if (wish > most) [best, most] = [s, wish];
    });
    if (best >= 0) {
      const s = best;
      const held = c.holders[c.free.indexOf(s)] === us.id;
      return { ...base, kind: 'land', target: state.owner[s], states: [s], cost: value(sim, s), text: `${us.name} takes ${stateName(s)} from ${name(state.owner[s])}${held ? ', which its army holds' : ''}.`, apply: () => give(sim, s, us.id) };
    }
  }

  // The first of the winners decides what becomes of the losers.
  if (first) {
    for (const id of c.losers) {
      const loser = sim.nation(id);
      if (c.decided.includes(id)) continue;
      c.decided.push(id);
      if (!loser.alive || loser.overlord !== NONE || sim.statesOf[id].length === 0 || opinion(sim, us.id, id) > 20) continue;
      const rest = sim.statesOf[id].reduce((sum, s) => sum + value(sim, s), 0);
      if (c.crushed.includes(id)) {
        return { ...base, kind: 'fate', target: id, cost: Math.min(seat.points, 0.2 * rest), text: '', apply: (terms) => dictate(sim, us, loser, c.defending, terms) };
      }
      if (rng.chance(c.defending ? 0.6 : c.greedy ? 0.25 : 0)) {
        return { ...base, kind: 'reparations', target: id, cost: Math.min(seat.points, 0.1 * rest), text: '', apply: (terms) => pay(sim, loser, us.id, false, terms) };
      }
    }
    // Peoples without a nation of their own get one back from those who surrendered.
    const lost = c.free.filter((s) => open(sim, c, s) && c.crushed.includes(state.owner[s]) && state.home[s] !== state.owner[s] && !sim.nation(state.home[s]).alive && sim.nation(state.home[s]).rebelOf === NONE);
    if (lost.length > 0) return { ...base, kind: 'peoples', states: lost, text: '', apply: (terms) => letGo(sim, null, lost, us.id, terms) };
    return null;
  }

  // An ally that could not take land asks for reparations instead.
  if (seat.took === 0 && !seat.asked && seat.points >= SMALL_CLAIM) {
    seat.asked = true;
    const payers = c.losers.filter((id) => {
      const n = sim.nation(id);
      return n.alive && n.overlord === NONE && sim.statesOf[id].length > 0 && !state.treaties.some((t) => t.kind === 'reparations' && t.from === id && t.to === us.id);
    }).sort((a, b) => sim.totals.civilian[b] - sim.totals.civilian[a] || a - b);
    const payer = payers[0];
    if (payer === undefined || !rng.chance(0.55 + 0.45 * IDEOLOGY_INFO[us.ideology].greed)) return null;
    const rest = sim.statesOf[payer].reduce((sum, s) => sum + value(sim, s), 0);
    const share = Math.max(0.03, Math.min(c.crushed.includes(payer) ? MOST_FULL : MOST_SMALL, (0.6 * seat.points) / Math.max(1, rest)));
    return {
      ...base, kind: 'reparations', target: payer, cost: seat.points, text: '',
      apply: (terms) => {
        const got = sign(sim, 'reparations', payer, us.id, PAY_YEARS, share);
        if (got > 0) terms.push(`${us.name} took no land, so ${name(payer)} pays it ${Math.round(100 * got)}% of its civilian factories for ${PAY_YEARS} years.`);
      },
    };
  }
  return null;
}

function give(sim: Sim, s: number, to: number): void {
  const { state } = sim;
  sim.nation(to).menace += (state.home[s] === to ? 0.1 : 1) * 0.012 * value(sim, s) ** 0.8;
  sim.remember(state.owner[s], to, -6);
  sim.setOwner(s, to);
}

/** One winner makes its next demand. Returns false when the conference is over. */
export function conferenceTurn(sim: Sim, c: Conference): boolean {
  for (let tries = 0; tries < c.seats.length; tries++) {
    const k = (c.next + tries) % c.seats.length;
    const seat = c.seats[k];
    if (seat.done) continue;
    if (!sim.nation(seat.nation).alive) {
      seat.done = true;
      continue;
    }
    const demand = demandOf(sim, c, seat, k === 0);
    if (!demand) {
      seat.done = true;
      continue;
    }
    const terms: string[] = [];
    demand.apply(terms);
    // Land that changed hands is run by its new owner, and armies leave it.
    sim.refresh();
    tidy(sim);
    const { apply: _, ...made } = demand;
    if (!made.text) made.text = terms.join(' ') || `${sim.nation(seat.nation).name} lets ${made.target >= 0 ? sim.nation(made.target).name : 'them'} be.`;
    seat.points = Math.max(0, Math.round(10 * (seat.points - made.cost)) / 10);
    if (made.kind === 'home' || made.kind === 'goal' || made.kind === 'land') seat.took += made.states.length;
    made.cost = Math.round(10 * made.cost) / 10;
    c.demands.push(made);
    c.next = (k + 1) % c.seats.length;
    sim.ownersChanged = true;
    return c.demands.length < MOST_DEMANDS;
  }
  return false;
}

/** Plays a conference to its end and closes it. */
export function finishConference(sim: Sim, c: Conference): void {
  while (conferenceTurn(sim, c));
  sim.state.conferences = sim.state.conferences.filter((o) => o !== c);
  sim.refresh();
  sim.count();
  closePeace(sim, c.war, c.winner, termsOf(sim, c), c);
}

/** What the conference decided, in a few sentences: who took which land first, then everything else. */
function termsOf(sim: Sim, c: Conference): string[] {
  const taken = new Map<number, number[]>();
  const rest: string[] = [];
  for (const d of c.demands) {
    if (d.kind === 'home' || d.kind === 'goal' || d.kind === 'land') taken.set(d.nation, [...(taken.get(d.nation) ?? []), ...d.states]);
    else rest.push(d.text);
  }
  return [...[...taken].map(([to, states]) => `${sim.nation(to).name} takes ${some(states.map((s) => sim.world.states[s].name))}.`), ...rest];
}

/** Once a day: every conference that the player watches moves on by one demand, and old ones end. */
export function conferences(sim: Sim): void {
  for (const c of [...sim.state.conferences]) {
    // The player sees it from its first demand.
    if (c.day === sim.state.day) continue;
    if (sim.state.day - c.day > PATIENCE || !conferenceTurn(sim, c)) finishConference(sim, c);
  }
}

/** Moves a conference on, by one demand or to its end. Returns false when there is no such conference. */
export function stepConference(sim: Sim, war: number, all: boolean): boolean {
  const c = sim.state.conferences.find((o) => o.war.id === war);
  if (!c) return false;
  if (all || !conferenceTurn(sim, c)) finishConference(sim, c);
  return true;
}

/** Keeps a war for the history. */
export function archive(sim: Sim, war: War, winner: 'attacker' | 'defender' | null, terms: string[], c: Conference | null): PastWar {
  const past: PastWar = {
    id: war.id, name: war.name, since: war.since, ended: sim.state.day, attacker: war.attacker, defender: war.defender, winner,
    members: war.members.map((m) => ({ ...m })), goals: war.goals, gone: war.gone, seats: c?.seats ?? [], demands: c?.demands ?? [], terms,
  };
  sim.state.pastWars.push(past);
  return past;
}
