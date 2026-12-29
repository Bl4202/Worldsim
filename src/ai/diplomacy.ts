import { COLLECTIVIST, LIBERAL, NATIONALIST, SYMPATHY } from '../content/ideologies.ts';
import { factionOf, opinion, subjectsOf } from '../sim/systems/diplomacy.ts';
import { seaDanger } from '../sim/systems/movement.ts';
import { stateValue } from '../sim/systems/peace.ts';
import { bigNation } from '../sim/systems/politics.ts';
import { canAttack } from '../sim/systems/war.ts';
import { type Goal, type Nation, NONE, type Sim } from '../sim/world.ts';
import { ambition } from './economy.ts';

const MONTH = 30;
/** Chance per month that a government with an ambition of 1 looks for a war. */
const EAGERNESS = 0.014;

/** Every nation thinks about the others once a month. */
export function diplomats(sim: Sim): void {
  for (const n of [...sim.living()]) {
    if (n.beaten) continue;
    if (n.plot && sim.state.day >= n.plot.until) strike(sim, n);
    if ((sim.state.day + n.id) % MONTH === 0) think(sim, n);
  }
}

/** Fighting worth of everyone who would stand up for a nation, without those who are friends of `against`. */
function shield(sim: Sim, nation: number, against: number): number {
  const n = sim.nation(nation);
  const all = new Set([nation, ...(factionOf(sim, nation)?.members ?? [])]);
  if (n.overlord !== NONE) all.add(n.overlord);
  for (const s of subjectsOf(sim, nation)) all.add(s.id);
  for (const p of sim.state.pacts) if (p.kind === 'guarantee' && p.b === nation) all.add(p.a);
  let sum = 0;
  for (const id of all) if (id !== against && !sim.nation(id).beaten) sum += sim.might(id) * (id === nation ? 1 : 0.7);
  return sum;
}

function sword(sim: Sim, n: Nation): number {
  let sum = sim.might(n.id);
  for (const s of subjectsOf(sim, n.id)) sum += 0.7 * sim.might(s.id);
  for (const id of factionOf(sim, n.id)?.members ?? []) if (id !== n.id && sim.nation(id).overlord !== n.id) sum += 0.35 * sim.might(id);
  // Armies that already fight elsewhere cannot be counted on.
  return sim.fighting(n.id) ? sum * 0.45 : sum;
}

function odds(sim: Sim, n: Nation, target: number): number {
  return (sword(sim, n) + 0.2) / (shield(sim, target, n.id) + 0.4) / (sim.closeness(n.id, target) === 1 ? 1 : 1.5);
}

function strike(sim: Sim, n: Nation): void {
  const { goal } = n.plot!;
  n.plot = null;
  const ready = canAttack(sim, n.id, goal.target) && odds(sim, n, goal.target) > 1.1 && n.exhaustion < 0.35 && n.stability > 0.25;
  const still = goal.states.filter((s) => sim.state.owner[s] === goal.target);
  if (!ready || (goal.states.length > 0 && still.length === 0)) return;
  sim.queue.push({ type: 'declareWar', nation: n.id, on: goal.target, goal: { ...goal, states: still } });
}

function think(sim: Sim, n: Nation): void {
  const { state, rng } = sim;
  if (n.overlord !== NONE) return;
  const near = sim.neighborsOf(n.id);
  const busy = sim.fighting(n.id);
  const eager = ambition(n) * EAGERNESS * Math.max(0, 1 - 2.5 * n.exhaustion) * (0.4 + n.stability) * (0.7 + 0.006 * state.tension) * (busy ? 0.25 : 1);
  if (!n.plot && n.stability > 0.3 && rng.chance(eager)) {
    const goal = choose(sim, n, near);
    if (goal) {
      sim.queue.push({ type: 'plot', nation: n.id, goal, days: Math.round(rng.range(80, 200)) });
      const them = sim.nation(goal.target);
      sim.remember(them.id, n.id, -15);
      state.tension = Math.min(100, state.tension + 0.3);
      const what = goal.kind === 'claim' ? `claims ${goal.states.length > 1 ? `${goal.states.length} states` : sim.world.states[goal.states[0]].name} of ${them.name}` : goal.kind === 'conquer' ? `threatens ${them.name}` : goal.kind === 'puppet' ? `wants to rule over ${them.name}` : `calls for the fall of the government of ${them.name}`;
      sim.record('diplomacy', bigNation(sim, n) ? 1 : 0, `${n.name} ${what}.`, [n.id, them.id], sim.capitalState(them));
    }
  }
  if (!busy) alliances(sim, n, near);
  promises(sim, n, near);
}

/** Looks for the neighbour that is most worth a war. */
function choose(sim: Sim, n: Nation, near: number[]): Goal | null {
  const { state } = sim;
  const bold = ambition(n);
  let best: Goal | null = null;
  let most = 12;
  for (const id of near) {
    const them = sim.nation(id);
    if (!canAttack(sim, n.id, id) || (n.faction >= 0 && n.faction === them.faction)) continue;
    const across = sim.closeness(n.id, id) === 2;
    if (across && (sim.totals.divisions[n.id] < 8 || n.fleet < 1.3 * them.fleet + 4 || seaDanger(sim, n.id) > 0.4)) continue;
    if (sim.pact('peace', n.id, id) && !sim.rng.chance(0.2 * bold)) continue;
    const chance = odds(sim, n, id);
    if (chance < 1.65 - 0.35 * Math.min(1.4, bold)) continue;
    const view = opinion(sim, n.id, id);
    const claims = sim.statesOf[id].filter((s) => state.home[s] === n.id);
    if (view > 25 && claims.length === 0) continue;
    if (n.ideology === LIBERAL && claims.length === 0 && them.menace < 0.35 && bold < 0.6) continue;
    const border = sim.statesOf[id].filter((s) => {
      const place = sim.map.states[s];
      return place.neighbors.some((t) => state.owner[t] === n.id) || (across && place.coastal && place.overseas.some((t) => state.owner[t] === n.id));
    });
    const value = border.reduce((sum, s) => sum + stateValue(sim, s), 0);
    const score = claims.length * 18 + Math.min(40, value) - view * 0.4 + 9 * Math.min(3, chance) + sim.rng.range(0, 14);
    if (score <= most) continue;
    most = score;
    best = { kind: 'claim', by: n.id, target: id, states: claims };
    if (claims.length > 0) continue;
    const small = sim.statesOf[id].length <= 3;
    if (n.ideology === NATIONALIST) best = { ...best, kind: 'conquer', states: small ? [...sim.statesOf[id]] : pick(sim, border, 0.45 * sim.statesOf[id].length) };
    else if (n.ideology === COLLECTIVIST) best.kind = them.ideology !== COLLECTIVIST && !small ? 'topple' : 'puppet';
    else if (n.ideology === LIBERAL) best.kind = 'topple';
    else best.states = pick(sim, border, small ? 1 : 3);
    if (best.kind === 'claim' && best.states.length === 0) best = null;
  }
  return best;
}

const pick = (sim: Sim, states: number[], most: number): number[] =>
  [...states].sort((a, b) => stateValue(sim, b) - stateValue(sim, a) || a - b).slice(0, Math.max(1, Math.round(most)));

/** The strongest neighbour that might attack, against what a nation can put up. */
function threat(sim: Sim, n: Nation, near: number[]): number {
  let most = 0;
  for (const id of near) {
    const them = sim.nation(id);
    if (them.beaten || (n.faction >= 0 && n.faction === them.faction)) continue;
    const view = opinion(sim, n.id, id);
    if (view < 5) most = Math.max(most, ((sim.might(id) + 0.5) / (shield(sim, n.id, id) + 0.5)) * (0.35 + ambition(them) + them.menace) * (view < -30 ? 1.3 : 1));
  }
  return most;
}

const FACTION_NAMES = [['League', 'Concord', 'Free Alliance'], ['Union', 'Workers’ Front', 'Red Accord'], ['Pact', 'Iron Pact', 'Order'], ['Holy League', 'Entente', 'Compact']];

function alliances(sim: Sim, n: Nation, near: number[]): void {
  const { state, rng } = sim;
  const ours = factionOf(sim, n.id);
  if (ours) {
    const leader = sim.nation(ours.leader);
    if (leader.id !== n.id && opinion(sim, n.id, leader.id) < -5 && rng.chance(0.12)) sim.queue.push({ type: 'leaveFaction', nation: n.id });
    else if (leader.id === n.id && state.tension < 3 && rng.chance(0.01)) sim.queue.push({ type: 'leaveFaction', nation: n.id });
    return;
  }
  const fear = threat(sim, n, near);
  if (state.tension < 6 && fear < 1.5) return;
  const all = sim.totals.people.reduce((a, b) => a + b, 0);
  let best = -1;
  let most = 18;
  for (const f of state.factions) {
    const leader = sim.nation(f.leader);
    if (SYMPATHY[n.ideology][leader.ideology] < 0 || sim.fighting(f.leader)) continue;
    const reach = f.members.some((m) => sim.closeness(n.id, m) > 0);
    const size = f.members.reduce((sum, m) => sum + sim.totals.people[m], 0) / all;
    if (!reach && !bigNation(sim, n)) continue;
    if (size > 0.22 || opinion(sim, f.leader, n.id) < 5) continue;
    const score = opinion(sim, n.id, f.leader) + 14 * Math.min(3, fear) + (reach ? 8 : 0);
    if (score > most) [best, most] = [f.id, score];
  }
  if (best >= 0) {
    if (rng.chance(0.015 + 0.03 * Math.min(3, fear) + 0.0006 * state.tension)) sim.queue.push({ type: 'joinFaction', nation: n.id, faction: best });
    return;
  }
  if (!bigNation(sim, n) || !rng.chance(0.012 + 0.0007 * state.tension)) return;
  const partner = near.filter((id) => {
    const o = sim.nation(id);
    return o.faction < 0 && o.overlord === NONE && !sim.fighting(id) && SYMPATHY[n.ideology][o.ideology] > 0.4 && opinion(sim, id, n.id) > 12;
  }).sort((a, b) => sim.totals.people[b] - sim.totals.people[a])[0];
  if (partner === undefined) return;
  const place = n.capital >= 0 ? sim.world.cities[n.capital].name : n.name;
  const name = `${place} ${rng.pick(FACTION_NAMES[n.ideology])}`;
  sim.queue.push({ type: 'foundFaction', nation: n.id, name, partner });
}

function promises(sim: Sim, n: Nation, near: number[]): void {
  const { rng, state } = sim;
  for (const id of near) {
    const them = sim.nation(id);
    if (them.overlord !== NONE || sim.atWar(n.id, id)) continue;
    const view = opinion(sim, n.id, id);
    // Good neighbours grow closer, bad ones further apart.
    sim.remember(n.id, id, view > 0 ? rng.range(-0.8, 1.8) : rng.range(-1.6, 1.1));
    if (n.faction >= 0 && n.faction === them.faction) continue;
    if (view > 12 && !sim.pact('peace', n.id, id) && opinion(sim, id, n.id) > 5 && rng.chance(0.03)) sim.queue.push({ type: 'pact', kind: 'peace', a: n.id, b: id, years: 6 });
  }
  // Strong and peaceful nations protect small neighbours when the world grows dangerous.
  if (state.tension < 15 || ambition(n) > 0.35 || !bigNation(sim, n) || sim.fighting(n.id) || !rng.chance(0.05)) return;
  const weak = near.filter((id) => sim.nation(id).overlord === NONE && sim.nation(id).faction < 0 && !sim.fighting(id) && sim.might(id) < 0.4 * sim.might(n.id) && opinion(sim, n.id, id) > 8 && !sim.pact('guarantee', n.id, id));
  if (weak.length > 0) sim.queue.push({ type: 'pact', kind: 'guarantee', a: n.id, b: rng.pick(weak), years: 8 });
}
