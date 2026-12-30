import { describe, expect, it } from 'vitest';
import { moods } from '../src/sim/systems/loyalty.ts';
import { unrestMonth } from '../src/sim/systems/unrest.ts';
import { start } from './tinyGame.ts';

describe('loyalty', () => {
  it('differs between the states of one nation', () => {
    const { sim } = start();
    const n = [...sim.living()].reduce((a, b) => (sim.statesOf[b.id].length > sim.statesOf[a.id].length ? b : a));
    const own = sim.statesOf[n.id];
    expect(new Set(own.map((s) => sim.state.loyalty[s].toFixed(2))).size).toBeGreaterThan(1);
  });

  it('falls where war has wrecked the land', () => {
    const { sim } = start();
    const s = sim.statesOf[[...sim.living()][0].id][0];
    const before = moods(sim).goal[s];
    sim.state.damage[s] = 0.5;
    expect(moods(sim).goal[s]).toBeLessThan(before);
  });

  it('grows in conquered land as the years go by', () => {
    const { sim } = start();
    const [a, b] = sim.living();
    const s = sim.statesOf[b.id][0];
    sim.setOwner(s, a.id);
    const fresh = moods(sim).goal[s];
    sim.state.day += 5 * sim.state.yearLength;
    expect(moods(sim).goal[s]).toBeGreaterThan(fresh + 0.05);
  });

  it('does not let freshly conquered land rise at once', () => {
    const { sim } = start();
    const [a, b] = sim.living();
    const taken = [...sim.statesOf[b.id]].slice(0, -1);
    for (const s of taken) sim.setOwner(s, a.id);
    sim.refresh();
    sim.count();
    const nations = sim.state.nations.length;
    for (let month = 0; month < 24; month++) {
      for (const s of taken) sim.state.loyalty[s] = 0;
      unrestMonth(sim, 30);
      sim.state.day += 30;
    }
    expect(sim.state.wars).toHaveLength(0);
    expect(sim.state.nations).toHaveLength(nations);
  });
});
