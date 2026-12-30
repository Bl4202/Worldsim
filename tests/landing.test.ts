import { describe, expect, it } from 'vitest';
import { comeAshore } from '../src/sim/systems/movement.ts';
import { start } from './tinyGame.ts';

describe('transports', () => {
  it('sail home when they are left at sea without orders', () => {
    const { sim } = start();
    const { map, paths } = sim;
    const n = sim.living().find((o) => sim.statesOf[o.id].some((s) => map.states[s].provinces.some((p) => map.coastal[p])))!;
    const port = sim.statesOf[n.id].flatMap((s) => map.states[s].provinces).find((p) => map.coastal[p])!;
    let sea = map.land;
    while (paths.water[sea] !== paths.water[port]) sea++;
    const d = sim.addDivision(n.id, 0, sea);
    comeAshore(sim);
    expect(d.path.length).toBeGreaterThan(0);
    const goal = d.path.at(-1)!;
    expect(goal).toBeLessThan(map.land);
    expect(sim.isFriend(n.id, sim.state.controller[goal])).toBe(true);
  });
});
