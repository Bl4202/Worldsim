/**
 * What a war is about, and what that means for how it is fought. A quarrel over a strip of land stays small. Whoever has
 * what it went to war for offers peace on just those terms. A war that has drawn in a dozen nations is fought for more
 * than what began it. And an alliance war goes on until the great members of one of the two alliances have fallen.
 */
import { type Goal, NONE, type Sim, type War } from '../world.ts';
import { sideOf, standing, stuck } from './fatigue.ts';
import { endWar, lostShare, some } from './peace.ts';
import { bigNation } from './politics.ts';
import { allianceWar, memberOf } from './war.ts';

/** The most states that a border war can be about and still be nobody else's business. */
const SMALL_STRIP = 2;
/** Nations still fighting in a war, and on each side of it, from which it is a great war. */
const [GREAT, GREAT_SIDE] = [10, 3];
/** The part of the wanted land that has to be in hand, and the part of a nation that has to be lost before it gives in to anything. */
const [MOST, BROKEN] = [0.75, 0.3];
/** Days that the prize has to be held before peace is offered: for a strip of land, and otherwise. */
const [STRIP_DAYS, HOLD_DAYS] = [20, 30];
/** How likely the other side is to agree every ten days, and what makes it more or less so: a stronger army, land of its own to show for the war, being worn out, a friend who has already given up. */
const [AGREES, STRONGER, AHEAD, TIRED, FALLEN] = [0.75, 0.6, 0.5, 0.5, 0.25];
/** The part of an alliance's people that makes a member one of its great ones, and the most of those there are. */
const [GREAT_MEMBER, MOST_GREAT] = [0.12, 5];

export const isInner = (war: War): boolean => war.goals.some((g) => g.kind === 'civil' || g.kind === 'free');
/** A quarrel over a state or two, which others mostly keep out of. */
export const isSmall = (war: War): boolean => war.goals.length > 0 && war.goals.every((g) => g.kind === 'border' && g.states.length <= SMALL_STRIP);
export const isAllianceWar = (war: War): boolean => war.goals.some((g) => g.kind === 'alliance');

/** The nations that an alliance stands or falls with, and that fight in a war: its leader and its largest members. */
export function greatMembers(sim: Sim, war: War, faction: number): number[] {
  const f = sim.state.factions.find((o) => o.id === faction);
  if (!f) return [];
  const { people } = sim.totals;
  const all = f.members.reduce((sum, m) => sum + people[m], 0);
  return f.members.filter((m) => memberOf(war, m) && sim.nation(m).overlord === NONE && (m === f.leader || people[m] > GREAT_MEMBER * all || bigNation(sim, sim.nation(m))))
    .sort((a, b) => Number(b === f.leader) - Number(a === f.leader) || people[b] - people[a] || a - b).slice(0, MOST_GREAT);
}

/** True when a side of a war has what one of its nations wants. */
export function aimMet(sim: Sim, war: War, goal: Goal): boolean {
  const us = memberOf(war, goal.by);
  if (!us) return false;
  const ours = (s: number) => memberOf(war, sim.holder(s))?.attacker === us.attacker;
  const target = sim.nation(goal.target);
  switch (goal.kind) {
    case 'claim': case 'conquer': case 'border': case 'liberate': {
      // Land that has gone to someone else in the meantime is no longer part of the quarrel.
      const wanted = goal.states.filter((s) => sim.state.owner[s] === goal.target);
      return wanted.filter(ours).length >= MOST * wanted.length;
    }
    case 'topple': case 'puppet': case 'humble': {
      if (target.beaten) return true;
      const capital = sim.capitalState(target);
      return lostShare(sim, target, ours) > BROKEN && (goal.kind === 'humble' || (capital >= 0 && ours(capital)));
    }
    case 'alliance': return goal.alliance === undefined || greatMembers(sim, war, goal.alliance.id).every((m) => sim.nation(m).beaten);
    default: return false;
  }
}

/** True when a side has everything that its nations went to war for. Those who have been beaten no longer have a say. */
function sideHasAims(sim: Sim, war: War, attacker: boolean): boolean {
  const goals = war.goals.filter((g) => memberOf(war, g.by)?.attacker === attacker && !sim.nation(g.by).beaten);
  // Nobody is left who wants anything, so there is nothing more to fight for.
  if (war.goals.length === 0) return attacker;
  return goals.length > 0 && goals.every((g) => aimMet(sim, war, g));
}

/** An alliance war is over when the great members of one of the alliances have all surrendered. */
function allianceFalls(sim: Sim, war: War): boolean {
  for (const g of war.goals) {
    const us = g.kind === 'alliance' ? memberOf(war, g.by) : undefined;
    if (!us || !g.alliance || !aimMet(sim, war, g)) continue;
    const fallen = greatMembers(sim, war, g.alliance.id).map((m) => sim.nation(m).name);
    sim.record('diplomacy', 2, fallen.length > 0 ? `The ${g.alliance.name} is beaten: ${some(fallen, 'members')} ${fallen.length > 1 ? 'have' : 'has'} surrendered.` : `The ${g.alliance.name} is no more, so there is nothing left to fight about in the ${war.name}.`, [g.target, g.by], sim.capitalState(sim.nation(g.target)));
    endWar(sim, war, us.attacker ? 'attacker' : 'defender', false);
    return true;
  }
  return false;
}

/** A war that has drawn in many nations on both sides is a great war from then on. */
function grow(sim: Sim, war: War): void {
  if (war.great !== undefined) return;
  const up = (attacker: boolean) => war.members.filter((m) => m.attacker === attacker && !m.beaten).length;
  const [a, d] = [up(true), up(false)];
  if (a + d < GREAT || Math.min(a, d) < GREAT_SIDE) return;
  war.great = sim.state.day;
  sim.record('war', 2, `${a + d} nations now fight in the ${war.name}. It has become a great war, about far more than what began it.`, [war.attacker, war.defender], sim.capitalState(sim.nation(war.defender)));
}

/**
 * Every ten days: whoever has had what it went to war for in hand for some weeks offers peace on those terms alone, and
 * everyone goes home if the other side agrees. That side fights on while it is clearly the stronger. Returns true when
 * the war is over.
 */
export function settle(sim: Sim, war: War): boolean {
  const { state, rng } = sim;
  if (isInner(war)) return false;
  if (isAllianceWar(war)) return allianceFalls(sim, war);
  grow(sim, war);
  const attacker = sideHasAims(sim, war, true) ? true : sideHasAims(sim, war, false) ? false : null;
  if (attacker === null) {
    delete war.held;
    return false;
  }
  // Nothing has changed hands since the last move, so the prize has been in hand at least as long.
  if (war.held?.attacker !== attacker) war.held = { attacker, since: Math.min(state.day, Math.max(war.since, war.moved)) };
  if (state.day - war.held.since < (isSmall(war) ? STRIP_DAYS : HOLD_DAYS)) return false;
  const [us, them] = [sideOf(sim, war, attacker), sideOf(sim, war, !attacker)];
  if (!us || !them) return false;

  const goal = war.goals.find((g) => memberOf(war, g.by)?.attacker === attacker && !sim.nation(g.by).beaten);
  const lead = goal ? (sim.nation(us.lead).beaten || !war.goals.some((g) => g.by === us.lead) ? goal.by : us.lead) : us.lead;
  const behind = standing(us, them) < 0;
  const fallen = goal !== undefined && sim.nation(goal.target).beaten;
  const chance = AGREES - STRONGER * Math.max(0, Math.log(them.might / us.might)) - (behind && !stuck(sim, war) ? AHEAD : 0) + TIRED * them.fatigue + (fallen ? FALLEN : 0);
  const [n, other] = [sim.nation(lead), sim.nation(them.lead)];
  const has = !goal ? 'has nothing left to fight for' : goal.states.length > 0 ? 'holds what it went to war for' : `has brought ${sim.nation(goal.target).name} down`;
  const say = (answer: string) => sim.record('diplomacy', bigNation(sim, n) ? 2 : 1, `${n.name} ${has} and offers peace in the ${war.name}. ${other.name} ${answer}.`, [n.id, other.id], sim.capitalState(n));
  if (!rng.chance(Math.max(0, Math.min(0.95, chance)))) {
    // Offers go on being made, but only the first refusal is news.
    if (!war.held.refused) say(them.might > us.might ? 'counts on its larger army and fights on' : 'fights on');
    war.held.refused = true;
    return false;
  }
  say('agrees');
  endWar(sim, war, attacker ? 'attacker' : 'defender', false, { aims: true });
  return true;
}

/** Adds something to what a war is about. Only for those who fight in it, against someone on the other side. */
export function addGoal(sim: Sim, id: number, goal: Goal): boolean {
  const war = sim.state.wars.find((w) => w.id === id);
  const [us, them] = war ? [memberOf(war, goal.by), memberOf(war, goal.target)] : [];
  if (!war || !us || !them || us.attacker === them.attacker || us.beaten || them.beaten || isInner(war)) return false;
  if (war.goals.some((g) => g.by === goal.by && g.target === goal.target && g.kind === goal.kind)) return false;
  const [n, target] = [sim.nation(goal.by), sim.nation(goal.target)];
  if (goal.kind === 'alliance') {
    const before = war.members.length;
    if (isAllianceWar(war) || !allianceWar(sim, war, goal, us.attacker)) return false;
    war.goals.push(goal);
    const more = war.members.length - before;
    sim.record('war', 2, `${n.name} turns the ${war.name} into a war to break up the ${goal.alliance!.name}, led by ${target.name}.${more > 0 ? ` ${more} more ${more > 1 ? 'nations take' : 'nation takes'} up arms.` : ''}`, [n.id, target.id], sim.capitalState(target));
    sim.count();
    return true;
  }
  war.goals.push(goal);
  const what = goal.states.length > 0 ? `take ${some(goal.states.map((s) => sim.world.states[s].name))} from ${target.name}` : goal.kind === 'topple' ? `bring down the government of ${target.name}` : `break the power of ${target.name}`;
  sim.record('war', bigNation(sim, n) ? 1 : 0, `${n.name} now fights to ${what}${goal.why ? ` ${goal.why}` : ''}.`, [n.id, target.id], sim.capitalState(target));
  return true;
}

