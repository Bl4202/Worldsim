import { describe, expect, it } from 'vitest';
import { declareWar } from '../src/sim/systems/war.ts';
import { giveUp, separatePeace, sickOfWar, wantsOut } from '../src/sim/systems/separate.ts';
import type { War } from '../src/sim/world.ts';
import { start } from './tinyGame.ts';

/** A war of one against two, where the second of the two has lost a state and can get out. */
function coalition() {
  const { sim } = start();
  const [a, b, c] = sim.living().filter((n) => sim.statesOf[n.id].length > 1);
  const war: War = {
    id: sim.state.nextId++, name: 'Test War', since: sim.state.day, attacker: a.id, defender: b.id, asked: [], moved: sim.state.day,
    members: [a, b, c].map((n) => ({ nation: n.id, attacker: n === a, score: 0, deaths: 0, beaten: false })),
    goals: [{ kind: 'conquer', by: a.id, target: b.id, states: [] }],
  };
  sim.state.wars.push(war);
  sim.refresh();
  const lost = sim.statesOf[c.id].find((s) => s !== sim.capitalState(c))!;
  for (const p of sim.map.states[lost].provinces) sim.setController(p, a.id);
  sim.count();
  return { sim, war, a, b, c, lost };
}

describe('a separate peace', () => {
  it('is only for those who do not lead a side', () => {
    const { sim, war, a, b, c } = coalition();
    expect(wantsOut(sim, war, a.id)).toBe(0);
    expect(wantsOut(sim, war, b.id)).toBe(0);
    expect(wantsOut(sim, war, c.id)).toBeGreaterThan(0);
  });

  it('costs occupied land, takes the nation out and leaves the others at war', () => {
    const { sim, war, a, b, c, lost } = coalition();
    separatePeace(sim, war, c.id);
    expect(sim.state.owner[lost]).toBe(a.id);
    expect(war.members.map((m) => m.nation)).toEqual([a.id, b.id]);
    expect(sim.atWar(a.id, c.id)).toBe(false);
    expect(sim.atWar(a.id, b.id)).toBe(true);
    expect(sim.pact('truce', a.id, c.id)).toBeDefined();
  });

  it('can come from too many dead or too little support at home', () => {
    const { sim, war, c } = coalition();
    c.warSupport = 0.8;
    expect(sickOfWar(sim, war, c.id)).toBeNull();
    war.members[2].deaths = 0.05 * sim.totals.people[c.id];
    expect(sickOfWar(sim, war, c.id)).toBe('losses');
    war.members[2].deaths = 0;
    c.warSupport = 0.2;
    expect(sickOfWar(sim, war, c.id)).toBe('support');
  });

  it('makes a government let its rebels go once it cannot carry on', () => {
    const { sim } = start();
    const [old, rebels] = sim.living().filter((n) => sim.statesOf[n.id].length > 1);
    expect(declareWar(sim, rebels.id, old.id, { kind: 'free', by: rebels.id, target: old.id, states: [...sim.statesOf[rebels.id]] })).toBe(true);
    const war = sim.state.wars.at(-1)!;
    old.warSupport = 0.9;
    expect(giveUp(sim, war)).toBe(false);
    old.warSupport = 0.1;
    expect(giveUp(sim, war)).toBe(true);
    expect(sim.state.wars).not.toContain(war);
    expect(sim.atWar(old.id, rebels.id)).toBe(false);
    expect(rebels.alive).toBe(true);
  });
});
