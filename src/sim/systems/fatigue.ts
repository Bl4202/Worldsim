/**
 * War fatigue ends the wars that no army decides. What a war has cost its people settles when a side has had enough,
 * and what was won on the ground settles who gets what at the peace conference.
 */
import { type Nation, type Sim, type War } from '../world.ts';
import { isAllianceWar, isInner } from './aims.ts';
import { endWar, stateValue } from './peace.ts';
import { bigNation } from './politics.ts';
import { BECAUSE, bled, LOW_SUPPORT, sickOfWar } from './separate.ts';
import { endurance, memberOf, touching } from './war.ts';

/** What tires a nation of a war: its dead, people who no longer believe in it, long years of war, and lost land. */
const [DEAD, UNWILLING, LONG, LAND] = [0.4, 0.3, 0.35, 0.4];
/** War support above the breaking point at which people begin to doubt, and the exhaustion at which a nation is worn out. */
const [DOUBT, WORN] = [0.2, 0.2];
/** How much a war against an enemy that nobody can reach adds. */
const POINTLESS = 0.35;
/** The fatigue at which a side starts to think of peace, how likely it then asks every ten days, and when it gives in to more than it has lost. */
const [HAD_ENOUGH, ASKS, GIVES_IN] = [0.6, 0.4, 0.9];
/** How much more it takes in an alliance war, where everything is at stake. */
const RESOLVED = 0.4;
/** Years of war before anyone asks. */
const FIRST_YEARS = 0.2;
/** Days without ground gained after which a front counts as stuck, and after which enemies who do not touch count as out of reach. */
const [STUCK_DAYS, REACH_DAYS] = [45, 90];
/** How likely a side that is winning and still moving forward is to hear an offer of peace, and one that is not. */
const [PRESSING, WILLING] = [0.2, 0.85];
/** The part of what the winners went to war for that a worn-out loser gives up although nobody holds it. */
const OFFERED = 0.34;

/** True when no ground has been gained for a long time. People at home tire much sooner of a war that leads nowhere. */
export const stuck = (sim: Sim, war: War): boolean => !isInner(war) && sim.state.day - war.moved > STUCK_DAYS;

/** How much a nation has had of a war: 0 when it is fresh, and about 1 when it cannot go on. */
export function fatigue(sim: Sim, war: War, nation: number): number {
  const n = sim.nation(nation);
  const { points, lost } = sim.totals;
  const doubt = Math.max(0, Math.min(1, (LOW_SUPPORT + DOUBT - n.warSupport) / DOUBT));
  const land = points[nation] > 0 ? lost[nation] / points[nation] / endurance(sim, n) : 0;
  return DEAD * Math.min(1.5, bled(sim, war, nation)) + UNWILLING * doubt + LONG * (n.exhaustion / WORN) + LAND * Math.min(1, land);
}

export interface Side {
  lead: number;
  fatigue: number;
  might: number;
  /** What the land of the other side is worth, and how much of that it holds. */
  theirs: number;
  won: number;
  /** Its dead next to what its people will bear, and its exhaustion. */
  pain: number;
}

export function sideOf(sim: Sim, war: War, attacker: boolean): Side | null {
  const up = war.members.filter((m) => m.attacker === attacker && !m.beaten).map((m) => m.nation);
  if (up.length === 0) return null;
  const first = attacker ? war.attacker : war.defender;
  const lead = up.includes(first) ? first : up.reduce((a, b) => (sim.might(b) > sim.might(a) ? b : a));
  const people = Math.max(1, up.reduce((sum, id) => sum + sim.totals.people[id], 0));
  // The one who leads has as much of a say as all the others together.
  const mean = (of: (id: number) => number) => 0.5 * of(lead) + (0.5 * up.reduce((sum, id) => sum + of(id) * sim.totals.people[id], 0)) / people;
  let [won, theirs] = [0, 0];
  for (const m of war.members) {
    if (m.attacker === attacker) continue;
    for (const s of sim.statesOf[m.nation]) {
      const value = stateValue(sim, s);
      theirs += value;
      if (memberOf(war, sim.holder(s))?.attacker === attacker) won += value;
    }
  }
  return {
    lead, fatigue: mean((id) => fatigue(sim, war, id)), might: up.reduce((sum, id) => sum + sim.might(id), 0) + 0.5, theirs, won,
    pain: mean((id) => Math.min(1.5, bled(sim, war, id)) + sim.nation(id).exhaustion / WORN),
  };
}

/**
 * Who comes out ahead when both sides stop where they stand: above 0 the attackers, below 0 the defenders. Land decides,
 * worth the same whoever lost it; strength and losses only break a tie. Who asked for peace does not count, or attackers
 * would lose what they have won.
 */
export const standing = (a: Side, d: Side): number => (5 * (a.won - d.won)) / Math.max(1, Math.min(a.theirs, d.theirs)) + 0.03 * Math.log(a.might / d.might) + 0.03 * (d.pain - a.pain);

/** What a worn-out loser gives up besides the land it has lost: some of what the winners went to war for, next to land they have. */
function offered(sim: Sim, war: War, attackers: boolean): number[] {
  const { state, map } = sim;
  const ours = (s: number) => memberOf(war, sim.holder(s))?.attacker === attackers;
  const out = new Set<number>();
  for (const g of war.goals) {
    if (memberOf(war, g.by)?.attacker !== attackers) continue;
    const home = sim.capitalState(sim.nation(g.target));
    const near = g.states.filter((s) => s !== home && state.owner[s] === g.target && !ours(s) && [...map.states[s].neighbors, ...map.states[s].overseas].some(ours))
      .sort((a, b) => stateValue(sim, b) - stateValue(sim, a) || a - b);
    for (const s of near.slice(0, Math.ceil(OFFERED * g.states.length))) out.add(s);
  }
  return [...out];
}

function reason(sim: Sim, war: War, n: Nation, apart: boolean): string {
  const sick = sickOfWar(sim, war, n.id);
  if (sick) return BECAUSE[sick];
  if (sim.totals.lost[n.id] > 0.25 * sim.totals.points[n.id]) return 'which has lost much of its land';
  return apart ? 'with no enemy within reach' : stuck(sim, war) ? 'tired of a front that does not move' : 'worn out by the war';
}

/**
 * Every ten days: a side that has had enough asks for peace. If the other side agrees, a conference decides what becomes
 * of the land that each has won. Returns true when the war is over.
 */
export function wearOut(sim: Sim, war: War): boolean {
  const { state, rng } = sim;
  if (isInner(war) || (state.day - war.since) / state.yearLength < FIRST_YEARS) return false;
  const [a, d] = [sideOf(sim, war, true), sideOf(sim, war, false)];
  if (!a || !d) return false;
  const apart = state.day - war.moved > REACH_DAYS && !war.members.some((m) => sim.nation(m.nation).landing?.sailing) && !touching(sim, war);
  const extra = (apart ? POINTLESS : 0) - (isAllianceWar(war) ? RESOLVED : 0);
  const attackerAsks = a.fatigue >= d.fatigue;
  const [asks, hears] = attackerAsks ? [a, d] : [d, a];
  const tired = asks.fatigue + extra - HAD_ENOUGH;
  if (tired <= 0) return false;
  const lead = standing(a, d);
  // Whoever is winning and still moving forward would rather go on, unless its own people are tired too.
  const pressing = !stuck(sim, war) && (attackerAsks ? lead < 0 : lead > 0) && hears.fatigue + extra < HAD_ENOUGH;
  if (!rng.chance(Math.min(0.6, ASKS * tired) * (pressing ? PRESSING : WILLING))) return false;

  const winner = lead >= 0 ? 'attacker' : 'defender';
  const loser = winner === 'attacker' ? d : a;
  const more = loser.fatigue + extra >= GIVES_IN ? offered(sim, war, winner === 'attacker') : [];
  const [n, other] = [sim.nation(asks.lead), sim.nation(hears.lead)];
  sim.record('diplomacy', bigNation(sim, n) ? 2 : 1, `${n.name}, ${reason(sim, war, n, apart)}, asks ${other.name} for peace in the ${war.name}.`, [n.id, other.id], sim.capitalState(n));
  endWar(sim, war, winner, false, { offered: more });
  return true;
}
