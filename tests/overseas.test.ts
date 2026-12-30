import { describe, expect, it } from 'vitest';
import { choose, farShores, oceanTargets } from '../src/ai/diplomacy.ts';
import { INFANTRY } from '../src/content/forces.ts';
import { NATIONALIST } from '../src/content/ideologies.ts';
import type { Nation, Sim } from '../src/sim/world.ts';
import { declareWar } from '../src/sim/systems/war.ts';
import { run, start } from './tinyGame.ts';

/** Two nations with an ocean between them. The first gets a large army and fleet. */
function rivals(sim: Sim): [Nation, Nation] {
  for (const a of sim.living()) {
    const [first] = farShores(sim, a.id);
    if (!first) continue;
    for (let i = 0; i < 30; i++) sim.addDivision(a.id, INFANTRY, sim.capitalProvince(a));
    a.fleet = 500;
    sim.count();
    return [a, sim.nation(first[0])];
  }
  throw new Error('nobody lives across an ocean on the tiny world');
}

describe('nations across the ocean', () => {
  it('are found with their coast and how far it is', () => {
    const { sim } = start();
    const { map, state } = sim;
    let count = 0;
    for (const n of sim.living()) {
      for (const [id, { km, states }] of farShores(sim, n.id)) {
        count++;
        expect(sim.closeness(n.id, id)).toBe(0);
        expect(km).toBeGreaterThan(0);
        expect(states.length).toBeGreaterThan(0);
        for (const s of states) expect([state.owner[s], map.states[s].coastal]).toEqual([id, true]);
      }
    }
    expect(count).toBeGreaterThan(0);
  });

  it('are only thought of by those with an army and a fleet to get there', () => {
    const { sim } = start();
    const [us] = rivals(sim);
    expect(oceanTargets(sim, us).size).toBeGreaterThan(0);
    us.fleet = 0;
    expect(oceanTargets(sim, us).size).toBe(0);
  });

  it('are left alone when their fleets rule the sea', () => {
    const { sim } = start();
    const [us] = rivals(sim);
    for (const n of sim.living()) if (n !== us) n.fleet = 5000;
    expect(oceanTargets(sim, us).size).toBe(0);
  });

  it('can be what a government goes to war for', () => {
    const { sim } = start();
    const [us] = rivals(sim);
    us.ideology = NATIONALIST;
    const targets = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const goal = choose(sim, us, []);
      if (goal) targets.add(goal.target);
    }
    expect(targets.size).toBeGreaterThan(0);
    for (const id of targets) expect(sim.closeness(us.id, id)).toBe(0);
  });

  it('are invaded once there is a war', () => {
    const clock = start();
    const { sim } = clock;
    const [us, them] = rivals(sim);
    const land = sim.statesOf[them.id].flatMap((s) => sim.map.states[s].provinces);
    expect(declareWar(sim, us.id, them.id, { kind: 'conquer', by: us.id, target: them.id, states: [...sim.statesOf[them.id]] })).toBe(true);
    const taken = () => land.some((p) => sim.state.controller[p] === us.id);
    expect(run(clock, 250, taken)).toEqual([]);
    expect(taken()).toBe(true);
  });
});
