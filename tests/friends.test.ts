import { describe, expect, it } from 'vitest';
import { problems } from '../src/sim/check.ts';
import { friends } from '../src/sim/systems/friends.ts';
import { declareWar } from '../src/sim/systems/war.ts';
import { start } from './tinyGame.ts';

describe('friends outside an alliance', () => {
  it('send supplies and volunteers, and get the volunteers back', () => {
    const { sim } = start();
    const [a, b, c] = [...sim.living()].sort((x, y) => sim.army(y.id).length - sim.army(x.id).length);
    for (const n of [a, b, c]) Object.assign(n, { faction: -1, overlord: 0xffff, ideology: 0 });
    declareWar(sim, b.id, c.id, { kind: 'border', by: b.id, target: c.id, states: [] });
    sim.remember(a.id, b.id, 100);
    sim.remember(a.id, c.id, -100);
    const [army, stock] = [sim.army(a.id).length, a.stock[0]];
    friends(sim);
    const lent = sim.army(b.id).filter((d) => d.from === a.id).length;
    expect(a.stock[0]).toBeLessThan(stock);
    expect(lent).toBeGreaterThan(0);
    expect(sim.army(a.id).length).toBe(army - lent);
    expect([...problems(sim)]).toEqual([]);

    sim.state.wars = [];
    friends(sim);
    expect(sim.army(a.id).length).toBe(army);
    expect([...sim.state.divisions.values()].some((d) => d.from !== undefined)).toBe(false);
  });
});
