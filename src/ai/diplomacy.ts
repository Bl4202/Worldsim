import { COLLECTIVIST, LIBERAL, NATIONALIST, SYMPATHY } from '../content/ideologies.ts';
import { factionOf, opinion, reasons, subjectsOf } from '../sim/systems/diplomacy.ts';
import { RESOURCES } from '../mapbuild/economy.ts';
import { canCoup, COUP_COST, coupChance } from '../sim/systems/coup.ts';
import { cause } from '../sim/systems/loyalty.ts';
import { seaDanger } from '../sim/systems/movement.ts';
import { stateValue } from '../sim/systems/peace.ts';
import { bigNation } from '../sim/systems/politics.ts';
import { alliesToCall, canAttack } from '../sim/systems/war.ts';
import { chord, distanceKm } from '../sim/map.ts';
import { type Faction, type Goal, type GoalKind, type Nation, NONE, type Sim } from '../sim/world.ts';
import { ambition } from './economy.ts';
import { plansShowdown, raiseStakes, stillReady } from './warAims.ts';

const MONTH = 30;
/** Chance per month that a government with an ambition of 1 looks for a war. */
const EAGERNESS = 0.014;

type War = Sim['state']['wars'][number];

/** Days between the times that a nation at war thinks of calling its allies. */
const CALL_DAYS = 15;
/** The chance that it calls: when its side is not clearly stronger or is losing land, and when it is well ahead. */
const [BEHIND, AHEAD] = [1, 0.7];
/** How much stronger a side must be before the war counts as one-sided. */
const ONE_SIDED = 1.1;

/** Those who started a war, or are fought over in it, call their allies. A side that is not clearly ahead calls them all; one that is well ahead only calls those on the enemy's border. */
export function wantedAllies(sim: Sim, war: War, nation: number): number[] {
  const us = war.members.find((m) => m.nation === nation);
  if (!us || us.beaten) return [];
  const allies = alliesToCall(sim, war, nation);
  if (allies.length === 0) return [];
  const might = (attacker: boolean) => war.members.reduce((sum, m) => sum + (m.attacker === attacker && !m.beaten ? sim.might(m.nation) : 0), 0);
  const behind = might(us.attacker) < ONE_SIDED * might(!us.attacker) || sim.totals.lost[nation] > 0.05 * sim.totals.points[nation];
  if (!sim.rng.chance(behind ? BEHIND : AHEAD)) return [];
  if (behind) return allies;
  const foes = war.members.filter((m) => m.attacker !== us.attacker && !m.beaten).map((m) => m.nation);
  return allies.filter((id) => foes.some((f) => sim.closeness(id, f) === 1));
}

function calls(sim: Sim): void {
  for (const war of sim.state.wars) {
    if ((sim.state.day - war.since) % CALL_DAYS !== 1 || war.goals.some((g) => g.kind === 'civil' || g.kind === 'free')) continue;
    const principals = new Set([war.attacker, war.defender, ...war.goals.flatMap((g) => [g.by, g.target])]);
    for (const m of war.members) {
      if (!principals.has(m.nation)) continue;
      for (const ally of wantedAllies(sim, war, m.nation)) sim.queue.push({ type: 'callToArms', war: war.id, nation: m.nation, ally });
    }
  }
}

/** Every nation thinks about the others once a month. */
export function diplomats(sim: Sim): void {
  raiseStakes(sim);
  calls(sim);
  for (const n of [...sim.living()]) {
    if (n.beaten) continue;
    if (n.plot && sim.state.day >= n.plot.until) strike(sim, n);
    if ((sim.state.day + n.id) % MONTH === 0) think(sim, n);
  }
}

/** Everyone who would stand up for a nation, itself among them, without `against` and those who are beaten. */
function defenders(sim: Sim, nation: number, against: number): number[] {
  const n = sim.nation(nation);
  const all = new Set([nation, ...(factionOf(sim, nation)?.members ?? [])]);
  if (n.overlord !== NONE) all.add(n.overlord);
  for (const s of subjectsOf(sim, nation)) all.add(s.id);
  for (const p of sim.state.pacts) if (p.kind === 'guarantee' && p.b === nation) all.add(p.a);
  return [...all].filter((id) => id !== against && !sim.nation(id).beaten);
}

/** Their fighting worth. */
const shield = (sim: Sim, nation: number, against: number): number =>
  defenders(sim, nation, against).reduce((sum, id) => sum + sim.might(id) * (id === nation ? 1 : 0.7), 0);

function sword(sim: Sim, n: Nation): number {
  let sum = sim.might(n.id);
  for (const s of subjectsOf(sim, n.id)) sum += 0.7 * sim.might(s.id);
  for (const id of factionOf(sim, n.id)?.members ?? []) if (id !== n.id && sim.nation(id).overlord !== n.id) sum += 0.35 * sim.might(id);
  // Armies that already fight elsewhere cannot be counted on.
  return sim.fighting(n.id) ? sum * 0.45 : sum;
}

/** How much stronger an attacker has to be than over land, because only part of its army fits on the ships: across an ocean, over land, and after a short sail. */
const CROSSING = [1.8, 1, 1.5];

function odds(sim: Sim, n: Nation, target: number): number {
  return (sword(sim, n) + 0.2) / (shield(sim, target, n.id) + 0.4) / CROSSING[sim.closeness(n.id, target)];
}

/** The odds in a short war for a strip of land. A large enemy cannot bring all it has to one border, least of all while it fights elsewhere. */
export function localOdds(sim: Sim, n: Nation, target: number): number {
  const them = sim.nation(target);
  const own = sim.statesOf[target];
  const border = own.filter((s) => sim.map.states[s].neighbors.some((t) => sim.state.owner[t] === n.id)).length;
  const there = Math.max(0.3, Math.min(1, (2.5 * border) / Math.max(1, own.length))) * (sim.fighting(target) ? 0.4 : 1) * (1 - 0.5 * them.exhaustion);
  const friends = shield(sim, target, n.id) - sim.might(target);
  return (sword(sim, n) + 0.2) / (there * sim.might(target) + 0.5 * friends + 0.4) / CROSSING[sim.closeness(n.id, target)];
}

/** The odds that a government needs on the day itself, by what it fights for. */
const READY: Partial<Record<GoalKind, number>> = { border: 1.1, liberate: 1, humble: 0.95 };

function strike(sim: Sim, n: Nation): void {
  const { goal } = n.plot!;
  n.plot = null;
  if (goal.kind === 'alliance') {
    const now = stillReady(sim, n, goal);
    if (now) sim.queue.push({ type: 'declareWar', nation: n.id, on: now.target, goal: now });
    return;
  }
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
    : kind === 'alliance' ? `calls its allies to arms against the ${factionOf(sim, them.id)?.name}, led by ${them.name}`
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
  const showdown = !n.plot && !bound ? plansShowdown(sim, n) : null;
  if (showdown || (!n.plot && !bound && n.stability > 0.2 && rng.chance(eager))) {
    const goal = showdown ?? choose(sim, n, near);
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
    // Only a country in trouble has people who will move against their government.
    if (!canCoup(sim, n.id, id) || opinion(sim, n.id, id) > -5 || cause(sim, them) === '') continue;
    const score = coupChance(them, n.ideology) + (near.includes(id) ? 0.05 : 0) + sim.rng.range(0, 0.1);
    if (score > most) [best, most] = [id, score];
  }
  if (best >= 0) sim.queue.push({ type: 'coup', nation: n.id, on: best });
}

/** What the arms factories need, and the least of it that is enough. */
const VITAL = ['steel', 'tungsten', 'rubber', 'chromium'] as const;

/** Divisions that a nation needs before it thinks of a war after a short sail, and of one across an ocean. */
const [CROSS_ARMY, OCEAN_ARMY] = [4, 6];
/** How many nations across the ocean a government looks at when it wants a war. */
const OCEAN_PICKS = 3;
/** How far ahead of the other side's fleet its own has to be, and the smallest fleet that can carry an army across an ocean. */
const [FLEET_LEAD, OCEAN_FLEET] = [1.3, 8];
/** What a war across the ocean has against it: the effort, and one more for every so many km. */
const [OCEAN_EFFORT, OCEAN_KM] = [8, 900];

/** A nation across the ocean: how far its coast is, and its states on that coast. */
export interface Shore {
  km: number;
  states: number[];
}

/** Every nation too far away to be a neighbour, but with a coast on the same sea. */
export function farShores(sim: Sim, nation: number): Map<number, Shore> {
  const { map, state, paths: { water } } = sim;
  const harbours = sim.statesOf[nation].flatMap((s) => map.states[s].provinces.filter((p) => map.coastal[p] === 1));
  const found = new Map<number, { least: number; from: number; to: number; states: Set<number> }>();
  if (harbours.length === 0) return new Map();
  for (let p = 0; p < map.land; p++) {
    if (!map.coastal[p]) continue;
    const s = map.stateOf[p];
    const id = state.owner[s];
    if (id === NONE || id === nation || sim.closeness(nation, id) !== 0) continue;
    let shore = found.get(id);
    for (const h of harbours) {
      if (water[h] !== water[p]) continue;
      if (!shore) found.set(id, (shore = { least: Infinity, from: h, to: p, states: new Set() }));
      shore.states.add(s);
      const far = chord(map.vec, h, p);
      if (far < shore.least) [shore.least, shore.from, shore.to] = [far, h, p];
    }
  }
  return new Map([...found].map(([id, { from, to, states }]) => [id, { km: distanceKm(map.vec, map.radiusKm, from, to), states: [...states] }]));
}

/**
 * The nations across the ocean that a government has in mind when it wants a war. The closest come to mind first, and
 * only those whose friends cannot stop its ships. A nation without a real army and fleet looks no further than its neighbours.
 */
export function oceanTargets(sim: Sim, n: Nation): Map<number, Shore> {
  if (sim.totals.divisions[n.id] < OCEAN_ARMY || n.fleet < OCEAN_FLEET || sim.fighting(n.id)) return new Map();
  const shores = [...farShores(sim, n.id)].map(([id, shore]) => ({ id, shore, far: shore.km * sim.rng.range(0.5, 1.5) }));
  const picked = shores.sort((a, b) => a.far - b.far || a.id - b.id).filter(({ id }) => {
    const them = sim.nation(id);
    if (!canAttack(sim, n.id, id) || (n.faction >= 0 && n.faction === them.faction)) return false;
    const fleets = defenders(sim, id, n.id).reduce((sum, d) => sum + sim.nation(d).fleet, 0);
    return n.fleet >= FLEET_LEAD * fleets + OCEAN_FLEET && odds(sim, n, id) >= 1;
  });
  return new Map(picked.slice(0, OCEAN_PICKS).map(({ id, shore }) => [id, shore]));
}

/** Looks for the nation, and the reason, that is most worth a war: a neighbour, or someone across the ocean. */
export function choose(sim: Sim, n: Nation, near: number[]): Goal | null {
  const { state, rng } = sim;
  const kinds = RESOURCES.length;
  const bold = ambition(n);
  const missing = sim.totals.military[n.id] < 2 ? [] : VITAL.filter((r) => sim.totals.resources[n.id * kinds + RESOURCES.indexOf(r)] < 2);
  let best: Goal | null = null;
  let most = 12;
  const shores = oceanTargets(sim, n);
  for (const id of [...near, ...shores.keys()]) {
    const them = sim.nation(id);
    const shore = shores.get(id);
    const effort = shore ? OCEAN_EFFORT + shore.km / OCEAN_KM : 0;
    const offer = (score: number, goal: Omit<Goal, 'by'>) => {
      const luck = score - effort + rng.range(0, 14);
      if (luck > most) [best, most] = [{ ...goal, by: n.id }, luck];
    };
    if (!canAttack(sim, n.id, id) || (n.faction >= 0 && n.faction === them.faction)) continue;
    const across = sim.closeness(n.id, id) === 2;
    if (across && (sim.totals.divisions[n.id] < CROSS_ARMY || n.fleet < FLEET_LEAD * them.fleet + 4 || seaDanger(sim, n.id) > 0.4)) continue;
    if (sim.pact('peace', n.id, id) && !rng.chance(0.2 * bold)) continue;
    const view = opinion(sim, n.id, id);
    const claims = sim.statesOf[id].filter((s) => state.home[s] === n.id);
    if (view > 25 && claims.length === 0) continue;
    const chance = odds(sim, n, id);
    const strong = chance >= 1.65 - 0.35 * Math.min(1.4, bold);
    const border = shore?.states ?? sim.statesOf[id].filter((s) => {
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
    if (border.length > 0 && !across && !shore && (claims.length > 0 || (!calm && view < 15)) && (!strong || them.ideology === n.ideology || rng.chance(0.3))) {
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

/** The largest share of the world's people that an alliance takes in. */
const BIGGEST = 0.2;
/** Monthly chances of founding an alliance, for great powers and for the rest. */
const [FOUND_BIG, FOUND_SMALL] = [0.012, 0.0035];
/** The most alliances there are in the world at once. */
export const MOST_ALLIANCES = 10;
/** How much of the usual chance of founding an alliance is left: the more there already are, the less room for another. */
export const foundingRoom = (alliances: number): number => Math.max(0, 1 - alliances / MOST_ALLIANCES) ** 3;
/** World tension up to which the world counts as calm, and from which everyone thinks of alliances. */
const [CALM, ALARMED] = [12, 65];
/** The part of the full readiness that is there even in a calm world, so that a few alliances form early. */
const EARLY = 0.3;
/** While there are fewer alliances than this, founding one does not wait for the world to grow tense. */
const FIRST_BLOCS = 2;
/** How ready the world is for alliances, up to 1. A calm world has a few; they only spread as wars raise the tension. */
export const blocMood = (tension: number): number => EARLY + (1 - EARLY) * Math.min(1, Math.max(0, (tension - CALM) / (ALARMED - CALM))) ** 2;
/** How much more a nation wants to join an alliance that holds a larger share of the world's people. */
const PULL = 5;
/** War exhaustion from which a member starts to want peace more than friends, and its monthly chance of leaving when worn right out. */
const [TIRED, WEARY] = [0.12, 0.03];

/** Years that a new alliance holds together before anyone thinks of leaving. */
const HONEYMOON = 5;
/** Chances per month that a member leaves: because it has fallen out with the leader, or because nothing threatens it. */
const [FALLEN_OUT, NO_NEED] = [0.002, 0.0002];
/** What the two think of each other after one walks out, so that it does not come straight back. */
const PARTING = -25;

/** The chance this month that a member walks out of its alliance. Its leader stays. */
export function partingChance(sim: Sim, n: Nation, ours: Faction, fear: number): number {
  const { state } = sim;
  if (ours.leader === n.id || state.day - ours.since < HONEYMOON * state.yearLength) return 0;
  // Being allies makes any leader look good, so that is left out when asking whether they still get on.
  const view = reasons(sim, n.id, ours.leader).reduce((sum, r) => sum + (r.text === 'Allies' ? 0 : r.value), 0);
  if (view < -5) return FALLEN_OUT;
  return fear < 1 && state.tension < 35 ? NO_NEED : 0;
}

/**
 * The chance this month that a member leaves because it is worn out by war. Not while it fights a war of its own, for
 * then it needs its friends; most of all when it is being dragged through the wars of others.
 */
export function wearyChance(sim: Sim, n: Nation, ours: Faction): number {
  if (ours.leader === n.id || n.exhaustion <= TIRED) return 0;
  const wars = sim.state.wars.filter((w) => w.members.some((m) => m.nation === n.id && !m.beaten));
  if (wars.some((w) => w.attacker === n.id || w.defender === n.id || w.goals.some((g) => g.target === n.id))) return 0;
  return WEARY * Math.min(1, (n.exhaustion - TIRED) / 0.1) * (wars.length > 0 ? 1.5 : 1);
}

/** Years before a leader may wind an alliance up, and the chance per month that it does: in quiet times, and otherwise. */
const LASTS = 10;
const [WIND_UP_QUIET, WIND_UP] = [0.005, 0.001];

/** The chance this month that the leader of an alliance ends it. Nobody does so while a member is at war. */
export function windUpChance(sim: Sim, ours: Faction): number {
  const { state } = sim;
  if (state.day - ours.since < LASTS * state.yearLength || ours.members.some((m) => sim.fighting(m))) return 0;
  return state.tension < 35 ? WIND_UP_QUIET : WIND_UP;
}

function alliances(sim: Sim, n: Nation, near: number[]): void {
  const { state, rng } = sim;
  const ours = factionOf(sim, n.id);
  if (ours) {
    const leader = sim.nation(ours.leader);
    const weary = wearyChance(sim, n, ours);
    if (weary > 0 && rng.chance(weary)) {
      sim.remember(leader.id, n.id, PARTING / 2);
      sim.queue.push({ type: 'leaveFaction', nation: n.id, why: sim.fighting(n.id) ? 'worn out by the wars of its allies' : 'weary of war' });
      return;
    }
    const chance = partingChance(sim, n, ours, threat(sim, n, near));
    if (chance > 0 && rng.chance(chance)) {
      sim.remember(leader.id, n.id, PARTING);
      sim.remember(n.id, leader.id, PARTING);
      sim.queue.push({ type: 'leaveFaction', nation: n.id });
    } else if (leader.id === n.id) {
      const end = windUpChance(sim, ours);
      if (end > 0 && rng.chance(end)) sim.queue.push({ type: 'dissolveFaction', faction: ours.id });
    }
    return;
  }
  const fear = threat(sim, n, near);
  const all = sim.totals.people.reduce((a, b) => a + b, 0);
  let best = -1;
  let most = 18;
  for (const f of state.factions) {
    const leader = sim.nation(f.leader);
    if (SYMPATHY[n.ideology][leader.ideology] < 0 || sim.fighting(f.leader)) continue;
    const reach = f.members.some((m) => sim.closeness(n.id, m) > 0);
    const size = f.members.reduce((sum, m) => sum + sim.totals.people[m], 0) / all;
    if (!reach && !bigNation(sim, n)) continue;
    if (size > BIGGEST || opinion(sim, f.leader, n.id) < 5) continue;
    // A strong alliance draws others to it.
    const score = opinion(sim, n.id, f.leader) + 14 * Math.min(3, fear) + (reach ? 8 : 0) + PULL * size;
    if (score > most) [best, most] = [f.id, score];
  }
  if (best >= 0) {
    if (rng.chance(blocMood(state.tension) * (0.009 + 0.011 * Math.min(3, fear) + 0.0002 * state.tension))) sim.queue.push({ type: 'joinFaction', nation: n.id, faction: best });
    return;
  }
  const mood = state.factions.length < FIRST_BLOCS ? 1 : blocMood(state.tension);
  if (!rng.chance(mood * foundingRoom(state.factions.length) * ((bigNation(sim, n) ? FOUND_BIG : FOUND_SMALL) + 0.0007 * state.tension))) return;
  const partner = near.filter((id) => {
    const o = sim.nation(id);
    return o.faction < 0 && o.overlord === NONE && !sim.fighting(id) && SYMPATHY[n.ideology][o.ideology] > 0.3 && opinion(sim, id, n.id) > 8;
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
