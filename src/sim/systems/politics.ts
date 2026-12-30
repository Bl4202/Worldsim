import { COLLECTIVIST, IDEOLOGIES, IDEOLOGY_INFO, LIBERAL, NATIONALIST, SYMPATHY, TRADITIONAL } from '../../content/ideologies.ts';
import { CONSCRIPTION, ECONOMY } from '../../content/laws.ts';
import { titleOf } from '../../content/leaders.ts';
import { familyOf } from '../../content/governments.ts';
import type { Rng } from '../../shared/rng.ts';
import type { Nation, Sim } from '../world.ts';
import { newRulers } from './diplomacy.ts';
import { traitSum } from './economy.ts';
import { stuck } from './fatigue.ts';
import { civilWar } from './unrest.ts';

const TERM_YEARS = 4;

export const leaderTitle = (n: Pick<Nation, 'government' | 'ideology' | 'leader'>): string => titleOf(n.government, n.ideology, n.leader.woman);

/** How the camps stand in a nation when a game starts. */
export function startingSupport(rng: Rng, government: string): { ideology: number; support: number[]; votes: boolean } {
  const chances: Record<string, number[]> = {
    republic: [0.58, 0.16, 0.21, 0.05], union: [0.62, 0.22, 0.12, 0.04], crown: [0.16, 0.05, 0.19, 0.6], noble: [0.24, 0.04, 0.12, 0.6], steppe: [0.06, 0.12, 0.27, 0.55],
  };
  let ideology = 0;
  let roll = rng.float();
  const odds = government === 'commune' ? [0, 1, 0, 0] : government === 'national state' ? [0, 0, 1, 0] : chances[familyOf(government)];
  while (ideology < 3 && (roll -= odds[ideology]) > 0) ideology++;
  const support = IDEOLOGIES.map((_, i) => (i === ideology ? rng.range(1.6, 3) : rng.range(0.15, 1)));
  const total = support.reduce((a, b) => a + b, 0);
  return { ideology, support: support.map((v) => v / total), votes: ideology === LIBERAL || (ideology === TRADITIONAL && rng.chance(0.3)) };
}

function stabilityGoal(sim: Sim, n: Nation): number {
  const { state } = sim;
  let restless = 0;
  let people = 0;
  for (const s of sim.statesOf[n.id]) {
    people += state.population[s];
    restless += state.population[s] * (1 - state.loyalty[s]);
  }
  return 0.48 + 0.55 * (n.support[n.ideology] - 0.3) + traitSum(n, 'stability') + CONSCRIPTION[n.conscription].stability - 0.45 * n.exhaustion - 0.35 * (people > 0 ? restless / people : 0)
    - 0.22 * n.defeat - (n.slump > 0 ? 0.12 : 0) - (sim.treaty('reparations', n.id) ? 0.05 : 0)
    + (n.ideology === COLLECTIVIST || n.ideology === NATIONALIST ? 0.06 : 0) + (n.overlord < sim.state.nations.length ? -0.05 : 0);
}

function warSupportGoal(sim: Sim, n: Nation): number {
  const attacked = sim.state.wars.some((w) => w.members.some((m) => m.nation === n.id && !m.attacker));
  const danger = attacked ? 0.4 : sim.fighting(n.id) ? 0.12 : sim.threats(n.id).length > 0 ? 0.3 : 0;
  return 0.22 + IDEOLOGY_INFO[n.ideology].warSupport + traitSum(n, 'warSupport') + 0.0035 * sim.state.tension + danger - 0.5 * n.exhaustion;
}

/** What every day of war adds to the exhaustion of a nation, and how much more one does that leads nowhere. */
const [WAR_DAY, STUCK_DAY] = [0.00018, 0.0006];

const clamp = (v: number, low = 0, high = 1) => Math.max(low, Math.min(high, v));

/** Several days of politics in every nation. */
export function politics(sim: Sim, days: number): void {
  const { state, rng } = sim;
  const { day, yearLength } = state;
  const idle = new Set(state.wars.filter((w) => stuck(sim, w)).flatMap((w) => w.members.map((m) => m.nation)));
  for (const n of sim.living()) {
    n.power = Math.min(800, n.power + days * (1 + 0.8 * n.support[n.ideology] + 0.5 * n.stability));
    n.stability = clamp(n.stability + (stabilityGoal(sim, n) - n.stability) * 0.006 * days);
    n.warSupport = clamp(n.warSupport + (warSupportGoal(sim, n) - n.warSupport) * 0.012 * days);
    const { points, lost, own } = sim.totals;
    if (sim.fighting(n.id)) {
      const pain = WAR_DAY + (idle.has(n.id) ? STUCK_DAY : 0) + 0.0011 * (points[n.id] > 0 ? lost[n.id] / points[n.id] : 0) + 0.004 * (n.fallen / Math.max(1, own[n.id] * 0.05)) * 0.1;
      n.exhaustion = clamp(n.exhaustion + pain * days);
    } else n.exhaustion = clamp(n.exhaustion - 0.0009 * days);
    n.menace = Math.max(0, n.menace - 0.0004 * days);
    n.defeat = Math.max(0, n.defeat - days / (DEFEAT_YEARS * yearLength));
    hardTimes(sim, n, days);
    // Nobody can keep a war economy without a reason that people believe in.
    if (n.economy > 0 && n.warSupport < ECONOMY[n.economy].warSupport - 0.15) n.economy--;

    opinions(sim, n, days);
    const age = (day - n.leader.born) / yearLength;
    if (rng.chance(days / yearLength * clamp(0.004 * 1.105 ** (age - 45), 0, 0.6))) succeed(sim, n, age);
    if (n.election > 0 && day >= n.election) elect(sim, n);
    else if (n.stability < 0.3 && !sim.fighting(n.id)) unrest(sim, n, days);
  }
}

/** Years until a lost war is forgotten, and the chance per year that an untroubled economy falls on hard times. */
const DEFEAT_YEARS = 4;
const SLUMP_RISK = 0.012;

/** An economy can fail. War, defeat and reparations make that much more likely. */
function hardTimes(sim: Sim, n: Nation, days: number): void {
  const { state, rng } = sim;
  const weight = bigNation(sim, n) ? 1 : 0;
  if (n.slump > 0) {
    if (state.day < n.slump) return;
    n.slump = 0;
    sim.record('politics', 0, `${n.name} comes out of its hard times.`, [n.id], sim.capitalState(n));
    return;
  }
  const risk = SLUMP_RISK * (1 + 4 * n.exhaustion + 2 * n.defeat + (sim.treaty('reparations', n.id) ? 1.5 : 0));
  if (!rng.chance((days / state.yearLength) * risk)) return;
  n.slump = state.day + Math.round(rng.range(1, 2.5) * state.yearLength);
  sim.record('politics', weight, `Hard times hit ${n.name}: businesses fail and people go without work.`, [n.id], sim.capitalState(n));
}

/** What people think shifts with the news, the neighbours, and time. */
function opinions(sim: Sim, n: Nation, days: number): void {
  const { rng, state } = sim;
  const pull = [0, 0, 0, 0];
  pull[n.ideology] += 0.5 * (n.stability - 0.45) + 0.12;
  pull[NATIONALIST] += 0.0022 * state.tension + (sim.fighting(n.id) ? 0.1 : 0) - 0.05;
  pull[COLLECTIVIST] += 0.35 * n.exhaustion - 0.02;
  pull[LIBERAL] += 0.02 + (sim.fighting(n.id) ? -0.08 : 0.04);
  const overlord = state.nations[n.overlord];
  if (overlord) pull[overlord.ideology] += 0.25;
  const speed = 0.0011 * days;
  let total = 0;
  for (let i = 0; i < 4; i++) {
    n.support[i] = Math.max(0.02, n.support[i] * (1 + speed * pull[i]) + rng.gauss() * 0.0025 * Math.sqrt(days));
    total += n.support[i];
  }
  for (let i = 0; i < 4; i++) n.support[i] /= total;
}

const inherits = (n: Nation) => ['crown', 'noble', 'steppe'].includes(familyOf(n.government)) && n.ideology === TRADITIONAL;

function succeed(sim: Sim, n: Nation, age: number): void {
  const old = `${leaderTitle(n)} ${n.leader.name}`;
  const family = inherits(n) ? n.leader.name.split(' ').slice(1).join(' ') : undefined;
  n.leader = sim.people.leader(sim.rng, homeState(sim, n), sim.state.day, sim.state.yearLength, family);
  n.stability = Math.max(0, n.stability - 0.06);
  sim.record('politics', bigNation(sim, n) ? 1 : 0, `${old} of ${n.name} dies aged ${Math.floor(age)}. ${leaderTitle(n)} ${n.leader.name} takes over.`, [n.id], sim.capitalState(n));
}

export const homeState = (sim: Sim, n: Nation): number => (n.capital >= 0 ? sim.world.cities[n.capital].state : sim.statesOf[n.id][0] ?? 0);

/** One of the nations whose news matter to everyone. */
export function bigNation(sim: Sim, n: Nation): boolean {
  const { people } = sim.totals;
  let larger = 0;
  for (const o of sim.living()) if (people[o.id] > people[n.id]) larger++;
  return larger < 12;
}

function elect(sim: Sim, n: Nation): void {
  const { rng, state } = sim;
  if (sim.fighting(n.id) && n.exhaustion > 0.02) {
    // No votes while the war goes on.
    n.election = state.day + Math.round(state.yearLength / 2);
    return;
  }
  n.election = state.day + TERM_YEARS * state.yearLength;
  // The camps that would end the votes find it harder to win one.
  const votes = n.support.map((s, i) => s * rng.range(0.8, 1.2) * (i === n.ideology ? 1.1 : i === LIBERAL ? 1.05 : i === TRADITIONAL ? 0.95 : 0.8));
  const winner = votes.indexOf(Math.max(...votes));
  const change = winner !== n.ideology;
  const tired = state.day - n.leader.since > 8 * state.yearLength;
  if (change) takeOver(sim, n, winner, false);
  else if (tired || rng.chance(0.35)) n.leader = sim.people.leader(rng, homeState(sim, n), state.day, state.yearLength);
  if (change) {
    const { adjective, name } = IDEOLOGY_INFO[winner];
    sim.record('politics', bigNation(sim, n) ? 1 : 0, `${name} win the election in ${n.name}. ${leaderTitle(n)} ${n.leader.name} forms a ${adjective.toLowerCase()} government.`, [n.id], sim.capitalState(n));
  }
}

/** Another camp takes power. By force, it also changes the form of government. */
export function takeOver(sim: Sim, n: Nation, ideology: number, force: boolean): void {
  const { state, rng } = sim;
  n.ideology = ideology;
  if (force) n.government = IDEOLOGY_INFO[ideology].government;
  n.leader = sim.people.leader(rng, homeState(sim, n), state.day, state.yearLength);
  n.support[ideology] = Math.max(n.support[ideology], 0.42);
  const total = n.support.reduce((a, b) => a + b, 0);
  n.support = n.support.map((s) => s / total);
  n.stability = Math.min(0.9, n.stability + (force ? 0.12 : 0.05));
  n.election = ideology === LIBERAL ? state.day + TERM_YEARS * state.yearLength : ideology === TRADITIONAL && n.election > 0 && !force ? n.election : 0;
  n.plot = null;
  // New rulers may want nothing to do with the old government's friends.
  newRulers(sim, n, force);
}

/** Governments without support can be thrown out, or split the nation. */
function unrest(sim: Sim, n: Nation, days: number): void {
  const { rng } = sim;
  const danger = ((0.3 - n.stability) / 0.3) ** 1.5 * 0.55 * (days / sim.state.yearLength);
  if (!rng.chance(danger)) return;
  let rival = -1;
  n.support.forEach((s, i) => i !== n.ideology && (rival < 0 || s > n.support[rival]) && (rival = i));
  if (n.support[rival] < 0.2) return;
  const split = sim.statesOf[n.id].length >= 4 && rng.chance(0.3 + 0.35 * (1 - SYMPATHY[rival][n.ideology]) / 2);
  if (split && civilWar(sim, n, rival)) return;
  const before = `${leaderTitle(n)} ${n.leader.name}`;
  takeOver(sim, n, rival, true);
  sim.record('politics', bigNation(sim, n) ? 2 : 1, `Coup in ${n.name}: the ${IDEOLOGY_INFO[rival].name.toLowerCase()} overthrow ${before}. ${leaderTitle(n)} ${n.leader.name} takes power.`, [n.id], sim.capitalState(n));
}
