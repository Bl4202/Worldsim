import { IDEOLOGY_INFO } from '../../content/ideologies.ts';
import { type Nation, NONE, type Sim } from '../world.ts';
import { opinion } from './diplomacy.ts';
import { bigNation, leaderTitle, takeOver } from './politics.ts';
import { civilWar } from './unrest.ts';
import { canAttack } from './war.ts';

/** Political power that it takes to plan a coup abroad. */
export const COUP_COST = 150;

/** Whether one nation could try to bring down the government of another in secret. Size does not matter for that. */
export function canCoup(sim: Sim, by: number, on: number): boolean {
  const [us, them] = [sim.nation(by), sim.nation(on)];
  return by !== on && us.alive && them.alive && !us.beaten && !them.beaten && us.power >= COUP_COST && us.ideology !== them.ideology
    && us.overlord === NONE && them.overlord !== by && !sim.atWar(by, on) && !sim.fighting(on) && them.rebelOf === NONE && !(us.faction >= 0 && us.faction === them.faction);
}

/** The chance that a coup brings our camp to power: best where the government is weak and we have followers. */
export const coupChance = (them: Nation, ideology: number): number => Math.max(0.08, Math.min(0.7, 0.75 - 1.1 * them.stability + 0.7 * them.support[ideology]));

/** One nation backs a coup in another. It may bring friends to power, tear the country apart, or come to light. */
export function coup(sim: Sim, by: number, on: number): boolean {
  if (!canCoup(sim, by, on)) return false;
  const { rng } = sim;
  const [us, them] = [sim.nation(by), sim.nation(on)];
  us.power -= COUP_COST;
  const weight = bigNation(sim, them) ? 2 : 1;
  const camp = IDEOLOGY_INFO[us.ideology].name.toLowerCase();
  const before = `${leaderTitle(them)} ${them.leader.name}`;
  if (rng.chance(coupChance(them, us.ideology))) {
    if (sim.statesOf[on].length >= 4 && rng.chance(0.25) && civilWar(sim, them, us.ideology)) {
      sim.record('politics', weight, `The coup in ${them.name} that ${us.name} backed splits the army.`, [on, by], sim.capitalState(them));
      return true;
    }
    takeOver(sim, them, us.ideology, true);
    sim.remember(on, by, 45);
    sim.remember(by, on, 30);
    sim.record('politics', weight, `Coup in ${them.name}, backed by ${us.name}: the ${camp} overthrow ${before}. ${leaderTitle(them)} ${them.leader.name} takes power.`, [on, by], sim.capitalState(them));
    return true;
  }
  // It fails, and everyone learns who was behind it.
  them.stability = Math.min(1, them.stability + 0.06);
  them.support[us.ideology] *= 0.8;
  const all = them.support.reduce((a, b) => a + b, 0);
  them.support = them.support.map((v) => v / all);
  us.menace += 0.08;
  sim.remember(on, by, -55);
  for (const o of sim.living()) if (o.id !== by && o.id !== on && opinion(sim, o.id, on) > 0) sim.remember(o.id, by, -8);
  // A victim that is strong enough does not leave it at that.
  const answer = !them.plot && sim.closeness(on, by) > 0 && sim.might(on) > 0.8 * sim.might(by) && canAttack(sim, on, by) && rng.chance(0.6);
  if (answer) them.plot = { goal: { kind: 'humble', by: on, target: by, states: [], why: 'in answer to its failed coup' }, until: sim.state.day + rng.int(120) + 40 };
  sim.record('politics', weight, `A coup in ${them.name} fails. ${us.name} was behind it${answer ? `, and ${them.name} swears to make it pay` : ''}.`, [on, by], sim.capitalState(them));
  return true;
}
