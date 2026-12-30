import { COLLECTIVIST, LIBERAL, NATIONALIST, SYMPATHY } from '../content/ideologies.ts';
import { factionOf, opinion, subjectsOf } from '../sim/systems/diplomacy.ts';
import { RESOURCES } from '../mapbuild/economy.ts';
import { canCoup, COUP_COST, coupChance } from '../sim/systems/coup.ts';
import { seaDanger } from '../sim/systems/movement.ts';
import { stateValue } from '../sim/systems/peace.ts';
import { bigNation } from '../sim/systems/politics.ts';
import { canAttack } from '../sim/systems/war.ts';
import { type Goal, type GoalKind, type Nation, NONE, type Sim } from '../sim/world.ts';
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

/** The odds in a short war for a strip of land. A large enemy cannot bring all it has to one border, least of all while it fights elsewhere. */
export function localOdds(sim: Sim, n: Nation, target: number): number {
  const them = sim.nation(target);
  const own = sim.statesOf[target];
  const border = own.filter((s) => sim.map.states[s].neighbors.some((t) => sim.state.owner[t] === n.id)).length;
  const there = Math.max(0.3, Math.min(1, (2.5 * border) / Math.max(1, own.length))) * (sim.fighting(target) ? 0.4 : 1) * (1 - 0.5 * them.exhaustion);
  const friends = shield(sim, target, n.id) - sim.might(target);
  return (sword(sim, n) + 0.2) / (there * sim.might(target) + 0.5 * friends + 0.4) / (sim.closeness(n.id, target) === 1 ? 1 : 1.5);
}

/** The odds that a government needs on the day itself, by what it fights for. */
const READY: Partial<Record<GoalKind, number>> = { border: 1.1, liberate: 1, humble: 0.95 };

function strike(sim: Sim, n: Nation): void {
  const { goal } = n.plot!;
  n.plot = null;
  const chance = goal.kind === 'border' ? localOdds(sim, n, goal.target) : odds(sim, n, goal.target);
  const ready = canAttack(sim, n.id, goal.target) && chance > (READY[goal.kind] ?? 1.1) && n.exhaustion < 0.35 && n.stability > (goal.kind === 'border' ? 0.15 : 0.25);
  const still = goal.states.filter((s) => sim.state.owner[s] === goal.target);
  if (!ready || (goal.states.length > 0 && still.length === 0)) return;
  sim.queue.push({ type: 'declareWar', nation: n.id, on: goal.target, goal: { ...goal, states: still } });
}

/** What a government announces before it goes to war. */
function threatText(sim: Sim, { kind, states, why }: Goal, them: Nation): string {
  const land = states.length > 1 ? `${states.length} states` : states.length === 1 ? sim.world.states[states[0]].name : 'land';
  const what = kind === 'claim' ? `claims ${land} of ${them.name}` : kind === 'border' ? `demands ${land} from ${them.name}` : kind === 'conquer' ? `threatens ${them.name}`
    : kind === 'puppet' ? `wants to rule over ${them.name}` : kind === 'liberate' ? `demands freedom for the peoples under ${them.name}` : kind === 'humble' ? `calls for ${them.name} to be humbled`
    : `calls for the fall of the government of ${them.name}`;
  return why ? `${what} ${why}` : what;
}

function think(sim: Sim, n: Nation): void {
  const { state, rng } = sim;
  if (n.overlord !== NONE) return;
  const near = sim.neighborsOf(n.id);
  const busy = sim.fighting(n.id);
  const bound = sim.treaty('disarmed', n.id) !== undefined;
  // Even a peaceful government acts when a neighbour swallows one nation after the other.
  const duty = near.some((id) => sim.nation(id).menace > 0.5) ? 0.2 : 0;
  const eager = (ambition(n) + duty) * EAGERNESS * Math.max(0, 1 - 2.5 * n.exhaustion) * (0.4 + n.stability) * (0.7 + 0.006 * state.tension) * (busy ? 0.25 : 1);
  if (!n.plot && !bound && n.stability > 0.2 && rng.chance(eager)) {
    const goal = choose(sim, n, near);
    if (goal) {
      const short = goal.kind === 'border';
      sim.queue.push({ type: 'plot', nation: n.id, goal, days: Math.round(short ? rng.range(40, 110) : rng.range(80, 200)) });
      const them = sim.nation(goal.target);
      sim.remember(them.id, n.id, -15);
      state.tension = Math.min(100, state.tension + 0.3);
      sim.record('diplomacy', bigNation(sim, n) ? 1 : 0, `${n.name} ${threatText(sim, goal, them)}.`, [n.id, them.id], sim.capitalState(them));
    }
  }
  if (!busy) alliances(sim, n, near);
  if (!busy) intrigue(sim, n, near);
  promises(sim, n, near);
}

/** The chance per month that a government with an ambition of 1 looks for someone to overthrow. The world sees one or two attempts a year. */
const INTRIGUE = 0.0018;

/** Some rivals are easier to bring down from within than on the battlefield, however large they are. */
function intrigue(sim: Sim, n: Nation, near: number[]): void {
  if (n.power < COUP_COST + 60 || n.stability < 0.35 || !sim.rng.chance(INTRIGUE * (0.25 + ambition(n)))) return;
  let best = -1;
  let most = 0.35;
  for (const id of new Set([...near, ...sim.living().filter((o) => bigNation(sim, o)).map((o) => o.id)])) {
    const them = sim.nation(id);
    if (!canCoup(sim, n.id, id) || opinion(sim, n.id, id) > -5) continue;
    const score = coupChance(them, n.ideology) + (near.includes(id) ? 0.05 : 0) + sim.rng.range(0, 0.1);
    if (score > most) [best, most] = [id, score];
  }
  if (best >= 0) sim.queue.push({ type: 'coup', nation: n.id, on: best });
}

/** What the arms factories need, and the least of it that is enough. */
const VITAL = ['steel', 'tungsten', 'rubber', 'chromium'] as const;

/** Looks for the neighbour, and the reason, that is most worth a war. */
function choose(sim: Sim, n: Nation, near: number[]): Goal | null {
  const { state, rng } = sim;
  const kinds = RESOURCES.length;
  const bold = ambition(n);
  const missing = sim.totals.military[n.id] < 2 ? [] : VITAL.filter((r) => sim.totals.resources[n.id * kinds + RESOURCES.indexOf(r)] < 2);
  let best: Goal | null = null;
  let most = 12;
  const offer = (score: number, goal: Omit<Goal, 'by'>) => {
    const luck = score + rng.range(0, 14);
    if (luck > most) [best, most] = [{ ...goal, by: n.id }, luck];
  };
  for (const id of near) {
    const them = sim.nation(id);
    if (!canAttack(sim, n.id, id) || (n.faction >= 0 && n.faction === them.faction)) continue;
    const across = sim.closeness(n.id, id) === 2;
    if (across && (sim.totals.divisions[n.id] < 8 || n.fleet < 1.3 * them.fleet + 4 || seaDanger(sim, n.id) > 0.4)) continue;
    if (sim.pact('peace', n.id, id) && !rng.chance(0.2 * bold)) continue;
    const view = opinion(sim, n.id, id);
    const claims = sim.statesOf[id].filter((s) => state.home[s] === n.id);
    if (view > 25 && claims.length === 0) continue;
    const chance = odds(sim, n, id);
    const strong = chance >= 1.65 - 0.35 * Math.min(1.4, bold);
    const border = sim.statesOf[id].filter((s) => {
      const place = sim.map.states[s];
      return place.neighbors.some((t) => state.owner[t] === n.id) || (across && place.coastal && place.overseas.some((t) => state.owner[t] === n.id));
    });
    const calm = n.ideology === LIBERAL && bold < 0.6;

    // To free those who live under foreign rule, or to stop a neighbour that has become a danger to everyone.
    const foreign = sim.statesOf[id].filter((s) => state.home[s] !== id && state.home[s] !== n.id && state.home[s] !== NONE);
    if (foreign.length > 0 && chance >= 1.15 && view < (calm ? 5 : -10)) {
      offer(8 + (calm ? 16 : 0) + 4 * Math.min(5, foreign.length) - 0.3 * view, { kind: 'liberate', target: id, states: foreign, why: 'in the name of freedom' });
    }
    if (them.menace > 0.5 && view < -15 && chance >= 1.05) offer(8 + 22 * Math.min(1.2, them.menace) - 0.25 * view, { kind: 'humble', target: id, states: [], why: 'to put an end to its conquests' });

    // A short war for a small prize works even against a much larger nation, if the moment is right.
    if (border.length > 0 && !across && (claims.length > 0 || (!calm && view < 15)) && (!strong || them.ideology === n.ideology || rng.chance(0.3))) {
      const local = localOdds(sim, n, id);
      const mine = claims.filter((s) => border.includes(s));
      const rich = missing.find((r) => border.some((s) => state.resources[s * kinds + RESOURCES.indexOf(r)] >= 4));
      const why = mine.length > 0 ? 'to bring its people home' : sim.fighting(id) ? 'while it fights elsewhere' : rich ? `for its ${rich}` : them.stability < 0.4 ? 'while it is weak at home'
        : n.stability < 0.45 ? 'to rally its own people' : bold > 0.55 ? 'and counts on a quick war' : null;
      if (why && local >= 1.45 - 0.25 * Math.min(1.2, bold)) {
        const richest = rich ? border.filter((s) => state.resources[s * kinds + RESOURCES.indexOf(rich)] >= 4) : [];
        const states = mine.length > 0 ? pick(sim, mine, 3) : richest.length > 0 ? pick(sim, richest, 1) : pick(sim, border, sim.statesOf[n.id].length > 5 ? 2 : 1);
        const value = states.reduce((sum, s) => sum + stateValue(sim, s), 0);
        offer(9 + 14 * mine.length + Math.min(14, value) - 0.35 * view + 6 * Math.min(2.5, local) + (sim.fighting(id) ? 8 : 0) + (rich ? 7 : 0) + (them.stability < 0.4 ? 4 : 0), { kind: 'border', target: id, states, why });
      }
    }

    // A war to the end, against those who are clearly weaker.
    if (!strong || (n.ideology === LIBERAL && claims.length === 0 && them.menace < 0.35 && bold < 0.6)) continue;
    const value = border.reduce((sum, s) => sum + stateValue(sim, s), 0);
    const score = claims.length * 18 + Math.min(40, value) - view * 0.4 + 9 * Math.min(3, chance);
    const small = sim.statesOf[id].length <= 3;
    if (claims.length > 0) offer(score, { kind: 'claim', target: id, states: claims, why: 'to bring its people home' });
    else if (n.ideology === NATIONALIST) offer(score, { kind: 'conquer', target: id, states: small ? [...sim.statesOf[id]] : pick(sim, border, 0.45 * sim.statesOf[id].length) });
    else if (n.ideology === COLLECTIVIST) offer(score, { kind: them.ideology !== COLLECTIVIST && !small ? 'topple' : 'puppet', target: id, states: [] });
    else if (n.ideology === LIBERAL) offer(score, { kind: 'topple', target: id, states: [] });
    else if (border.length > 0) offer(score, { kind: 'claim', target: id, states: pick(sim, border, small ? 1 : 3) });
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
