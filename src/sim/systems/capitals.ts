import type { Nation, Sim } from '../world.ts';

/**
 * Once a day: a nation that no longer owns its capital picks another one, and moves back when it can. While an enemy
 * only occupies the capital, it stays the capital, and the government sits in another city until it is free.
 */
export function capitals(sim: Sim): void {
  for (const n of sim.living()) {
    if (sim.statesOf[n.id].length === 0) continue;
    settle(sim, n);
    shelter(sim, n);
  }
}

function settle(sim: Sim, n: Nation): void {
  const before = n.capital;
  if (n.homeCapital >= 0 && owns(sim, n, n.homeCapital)) n.capital = n.homeCapital;
  else if (before < 0 || !owns(sim, n, before)) n.capital = largest(sim, n, () => true);
  if (n.capital === before) return;
  n.seat = -1;
  if (n.capital < 0) return;
  const { name, state } = sim.world.cities[n.capital];
  const verb = n.capital === n.homeCapital ? 'moves its capital back' : 'moves its capital';
  sim.record('politics', 1, `${n.name} ${verb} to ${name}.`, [n.id], state);
}

function shelter(sim: Sim, n: Nation): void {
  const free = (city: number) => sim.state.controller[sim.map.cityProvince[city]] === n.id;
  const before = n.seat;
  if (n.capital < 0 || free(n.capital)) n.seat = -1;
  else if (before < 0 || !owns(sim, n, before) || !free(before)) n.seat = largest(sim, n, free);
  if (n.seat === before) return;
  const city = n.seat >= 0 ? n.seat : n.capital;
  if (city < 0 || !free(city)) return;
  const { name, state } = sim.world.cities[city];
  const text = n.seat >= 0 ? `The government of ${n.name} flees to ${name}.` : `The government of ${n.name} returns to ${name}.`;
  sim.record('politics', 0, text, [n.id], state);
}

const owns = (sim: Sim, n: Nation, city: number): boolean => sim.state.owner[sim.world.cities[city].state] === n.id;

/** The city of its own that is worth the most, among those that will do, or -1. */
function largest(sim: Sim, n: Nation, will: (city: number) => boolean): number {
  const worth = (city: number) => sim.map.points[sim.map.cityProvince[city]];
  let best = -1;
  for (const s of sim.statesOf[n.id]) for (const c of sim.world.states[s].cities) if (will(c) && (best < 0 || worth(c) > worth(best))) best = c;
  return best;
}
