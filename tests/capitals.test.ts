import { describe, expect, it } from 'vitest';
import { capitals } from '../src/sim/systems/capitals.ts';
import type { Sim } from '../src/sim/world.ts';
import { start } from './tinyGame.ts';

/** A nation with a capital and a city in another state, and someone to lose them to. */
function pick(sim: Sim) {
  for (const n of sim.living()) {
    const home = sim.capitalState(n);
    if (n.capital < 0 || !sim.statesOf[n.id].some((s) => s !== home && sim.world.states[s].cities.length > 0)) continue;
    return { n, home, capital: n.capital, foe: sim.living().find((o) => o !== n)! };
  }
  throw new Error('no nation has cities in two states');
}

describe('capitals', () => {
  it('moves for good when the city changes hands, and moves back with it', () => {
    const { sim } = start();
    const { n, home, capital, foe } = pick(sim);
    sim.setOwner(home, foe.id);
    capitals(sim);
    expect(n.capital).not.toBe(capital);
    expect(sim.state.owner[sim.capitalState(n)]).toBe(n.id);
    expect(n.homeCapital).toBe(capital);
    sim.setOwner(home, n.id);
    capitals(sim);
    expect(n.capital).toBe(capital);
  });

  it('keeps an occupied capital and runs the nation from another city until it is free', () => {
    const { sim } = start();
    const { n, capital, foe } = pick(sim);
    const province = sim.capitalProvince(n);
    sim.setController(province, foe.id);
    capitals(sim);
    expect(n.capital).toBe(capital);
    expect(n.seat).toBeGreaterThanOrEqual(0);
    expect(sim.state.controller[sim.seatProvince(n)]).toBe(n.id);
    sim.setController(province, n.id);
    capitals(sim);
    expect(n.seat).toBe(-1);
    expect(sim.seatProvince(n)).toBe(province);
  });
});
