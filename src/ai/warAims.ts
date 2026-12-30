/** What governments want from wars that have grown large, and when the leader of an alliance takes on a rival alliance. */
import { COLLECTIVIST, LIBERAL, NATIONALIST } from '../content/ideologies.ts';
import { aimMet, isAllianceWar } from '../sim/systems/aims.ts';
import { factionOf, opinion } from '../sim/systems/diplomacy.ts';
import { stateValue } from '../sim/systems/peace.ts';
import { bigNation } from '../sim/systems/politics.ts';
import { canAttack, memberOf } from '../sim/systems/war.ts';
import { type Faction, type Goal, type Nation, NONE, type Sim, type War } from '../sim/world.ts';
import { ambition } from './economy.ts';

/** How many nations on each side of a great war want something for themselves, and how many states one of them asks for. */
const [CLAIMANTS, PRIZE] = [3, 3];

/** What a nation wants from its enemies in a great war: land of its own people, land next to its own, or the fall of a rival government. */
export function newAim(sim: Sim, war: War, n: Nation, taken: ReadonlySet<number> = new Set()): Goal | null {
  const { state, map } = sim;
  const us = memberOf(war, n.id)!;
  const foes = war.members.filter((m) => m.attacker !== us.attacker && !m.beaten && !war.goals.some((g) => g.by === n.id && g.target === m.nation))
    .map((m) => sim.nation(m.nation)).sort((a, b) => sim.might(b.id) - sim.might(a.id) || a.id - b.id);
  const best = (list: number[]) => list.sort((a, b) => stateValue(sim, b) - stateValue(sim, a) || a - b).slice(0, PRIZE);
  for (const foe of foes) {
    const own = sim.statesOf[foe.id].filter((s) => state.home[s] === n.id);
    if (own.length > 0) return { kind: 'claim', by: n.id, target: foe.id, states: best(own), why: 'to bring its people home' };
  }
  const rival = foes.find((f) => f.overlord === NONE && !taken.has(f.id) && f.ideology !== n.ideology && opinion(sim, n.id, f.id) < 0);
  if (rival && (n.ideology === LIBERAL || n.ideology === COLLECTIVIST)) return { kind: 'topple', by: n.id, target: rival.id, states: [] };
  for (const foe of foes) {
    const next = sim.statesOf[foe.id].filter((s) => s !== sim.capitalState(foe) && map.states[s].neighbors.some((t) => state.owner[t] === n.id));
    if (next.length > 0) return { kind: n.ideology === NATIONALIST ? 'conquer' : 'claim', by: n.id, target: foe.id, states: best(next) };
  }
  return rival ? { kind: 'humble', by: n.id, target: rival.id, states: [] } : null;
}

/** The day after a war has become a great one, those who carry it decide what they want from it. */
export function raiseStakes(sim: Sim): void {
  for (const war of sim.state.wars) {
    if (war.great === undefined || sim.state.day - war.great !== 1) continue;
    for (const attacker of [true, false]) {
      // One is enough to bring a government down.
      const taken = new Set(war.goals.filter((g) => g.states.length === 0 && memberOf(war, g.by)?.attacker === attacker).map((g) => g.target));
      const carry = war.members.filter((m) => m.attacker === attacker && !m.beaten && sim.nation(m.nation).overlord === NONE).map((m) => sim.nation(m.nation))
        .filter((n) => n.id === war.attacker || n.id === war.defender || factionOf(sim, n.id)?.leader === n.id || bigNation(sim, n))
        .sort((a, b) => sim.might(b.id) - sim.might(a.id) || a.id - b.id).slice(0, CLAIMANTS);
      for (const n of carry) {
        const goal = (!isAllianceWar(war) && breakUp(sim, war, n)) || newAim(sim, war, n, taken);
        if (!goal || aimMet(sim, war, goal)) continue;
        if (goal.states.length === 0 && goal.kind !== 'alliance') taken.add(goal.target);
        sim.queue.push({ type: 'addGoal', war: war.id, goal });
      }
    }
  }
}

/** The least that an alliance war is about: members of the alliance to be broken up, free ones only. */
const WORTH_IT = 3;
/** How much stronger an alliance has to be than its rival before its leader thinks of war, and still has to be on the day. */
const [CONFIDENT, READY] = [1.1, 0.95];
/** Chance per month that the leader of an alliance with an ambition of 1 plans such a war, in a world at the height of tension. */
const SHOWDOWN = 0.02;
/** How much of that is left while two alliances are already at war: the others watch how it goes. */
const WATCHING = 0.25;
/** World tension under which nobody dares, and how low the leader's opinion of its rival has to be. */
const [DARES, RIVAL] = [30, -15];
/** The chance that a leader who meets a rival alliance's leader in a great war turns it into a war between the two. */
const ESCALATES = 0.4;

/** What an alliance can put into the field. Armies that already fight elsewhere cannot be counted on. */
function strength(sim: Sim, f: Faction): number {
  return f.members.reduce((sum, m) => sum + (sim.nation(m).beaten ? 0 : sim.might(m) * (sim.fighting(m) ? 0.5 : 1)), 0) + 0.5;
}

const freeMembers = (sim: Sim, f: Faction) => f.members.filter((m) => sim.nation(m).overlord === NONE).length;
const against = (n: Nation, f: Faction): Goal => ({ kind: 'alliance', by: n.id, target: f.leader, states: [], alliance: { id: f.id, name: f.name } });

/** The rival alliance that the leader of an alliance would go to war with, or null. */
export function rivalAlliance(sim: Sim, n: Nation): Goal | null {
  const ours = factionOf(sim, n.id);
  if (!ours || ours.leader !== n.id || freeMembers(sim, ours) < 2) return null;
  let best: Faction | null = null;
  let most = 0;
  for (const f of sim.state.factions) {
    if (f === ours || freeMembers(sim, f) < WORTH_IT || !canAttack(sim, n.id, f.leader)) continue;
    const view = opinion(sim, n.id, f.leader);
    // Alliances that never meet have nothing to settle.
    const meet = ours.members.some((a) => f.members.some((b) => sim.closeness(a, b) > 0));
    const odds = strength(sim, ours) / strength(sim, f);
    if (view > RIVAL || !meet || odds < CONFIDENT) continue;
    // Bringing down a large rival is worth more than bullying a small one.
    const score = -view + 30 * Math.min(1, 1 / odds);
    if (score > most) [best, most] = [f, score];
  }
  return best && against(n, best);
}

/** Whether the leader of an alliance plans a war against a rival alliance this month. */
export function plansShowdown(sim: Sim, n: Nation): Goal | null {
  const { tension } = sim.state;
  if (tension < DARES || factionOf(sim, n.id)?.leader !== n.id || sim.fighting(n.id) || n.stability < 0.35 || n.exhaustion > 0.1) return null;
  const watching = sim.state.wars.some(isAllianceWar) ? WATCHING : 1;
  return sim.rng.chance(SHOWDOWN * watching * (0.2 + ambition(n)) * (tension / 100)) ? rivalAlliance(sim, n) : null;
}

/** On the day itself: the goal as it stands now, or null when the leader thinks better of it. */
export function stillReady(sim: Sim, n: Nation, goal: Goal): Goal | null {
  const [ours, rival] = [factionOf(sim, n.id), sim.state.factions.find((f) => f.id === goal.alliance?.id)];
  if (!ours || ours.leader !== n.id || !rival || !canAttack(sim, n.id, rival.leader) || strength(sim, ours) < READY * strength(sim, rival)) return null;
  return { ...goal, target: rival.leader };
}

/** In a great war, the leader of an alliance may set out to break up the alliance on the other side. */
function breakUp(sim: Sim, war: War, n: Nation): Goal | null {
  const ours = factionOf(sim, n.id);
  if (!ours || ours.leader !== n.id) return null;
  const us = memberOf(war, n.id)!;
  const rival = sim.state.factions.find((f) => f !== ours && war.members.some((m) => m.nation === f.leader && m.attacker !== us.attacker && !m.beaten));
  return rival && freeMembers(sim, rival) >= WORTH_IT && sim.rng.chance(ESCALATES) ? against(n, rival) : null;
}
