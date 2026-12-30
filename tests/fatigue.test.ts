import { describe, expect, it } from 'vitest';
import { execute } from '../src/sim/commands.ts';
import { fatigue, stuck, wearOut } from '../src/sim/systems/fatigue.ts';
import { politics } from '../src/sim/systems/politics.ts';
import { talks } from '../src/sim/systems/war.ts';
import type { GoalKind, Sim, War } from '../src/sim/world.ts';
import { start, yearLength } from './tinyGame.ts';

/** A war between two neighbours alone, a year old, over a strip of land that the attacker does not hold. */
function war(kind: GoalKind = 'border', seed = 'fatigue') {
  const { sim } = start(seed);
  const [a, b] = (() => {
    for (const x of sim.living()) for (const y of sim.living()) if (x !== y && sim.closeness(x.id, y.id) === 1 && sim.statesOf[y.id].length > 2 && sim.statesOf[x.id].length > 1) return [x, y];
    throw new Error('no two nations touch');
  })();
  const strip = sim.statesOf[b.id].find((s) => s !== sim.capitalState(b) && sim.map.states[s].neighbors.some((t) => sim.state.owner[t] === a.id)) ?? sim.statesOf[b.id][0];
  expect(execute(sim, { type: 'declareWar', nation: a.id, on: b.id, goal: { kind, by: a.id, target: b.id, states: [strip] } })).toBe(true);
  const w = sim.state.wars.at(-1)!;
  w.members = w.members.filter((m) => m.nation === a.id || m.nation === b.id);
  sim.refresh();
  sim.state.day += yearLength;
  for (const n of [a, b]) [n.warSupport, n.exhaustion] = [0.9, 0];
  w.moved = sim.state.day;
  sim.count();
  return { sim, w, a, b, strip };
}
const hold = (sim: Sim, s: number, nation: number) => {
  for (const p of sim.map.states[s].provinces) sim.setController(p, nation);
  sim.count();
};
const talkOn = (sim: Sim, w: War, times = 80) => {
  for (let i = 0; i < times && sim.state.wars.includes(w); i++) talks(sim);
};

describe('war fatigue', () => {
  it('grows with the dead, doubts at home, long years of war and lost land', () => {
    const { sim, w, a, b, strip } = war();
    const fresh = fatigue(sim, w, b.id);
    expect(fresh).toBeLessThan(0.1);
    b.exhaustion = 0.1;
    const long = fatigue(sim, w, b.id);
    b.warSupport = 0.45;
    const doubting = fatigue(sim, w, b.id);
    w.members.find((m) => m.nation === b.id)!.deaths = 0.004 * sim.totals.people[b.id];
    const bled = fatigue(sim, w, b.id);
    hold(sim, strip, a.id);
    const order = [fresh, long, doubting, bled, fatigue(sim, w, b.id)];
    for (let i = 1; i < order.length; i++) expect(order[i]).toBeGreaterThanOrEqual(order[i - 1]);
    expect(order[3]).toBeGreaterThan(order[0] + 0.3);
  });

  it('rises faster where the front is stuck', () => {
    const exhausted = (days: number) => {
      const { sim, w, a } = war();
      w.moved = sim.state.day - days;
      expect(stuck(sim, w)).toBe(days > 45);
      politics(sim, 5);
      return a.exhaustion;
    };
    expect(exhausted(100)).toBeGreaterThan(2 * exhausted(0));
  });

  it('is what ends a small war, not the calendar', () => {
    const { sim, w, a } = war();
    sim.state.day += 3 * yearLength;
    w.moved = sim.state.day;
    talkOn(sim, w);
    expect(sim.state.wars).toContain(w);
    a.exhaustion = 0.5;
    a.warSupport = 0.2;
    talkOn(sim, w);
    expect(sim.state.wars).not.toContain(w);
    expect(sim.state.log.some((e) => e.text.startsWith(`${a.name}, `) && e.text.includes('for peace in the'))).toBe(true);
  });

  it('lets tired attackers keep land that they hold', () => {
    const { sim, w, a, b, strip } = war('conquer');
    const other = sim.statesOf[b.id].find((s) => s !== strip && s !== sim.capitalState(b))!;
    hold(sim, strip, a.id);
    hold(sim, other, a.id);
    a.exhaustion = 0.6;
    a.warSupport = 0.2;
    w.moved = sim.state.day - 100;
    for (let i = 0; i < 80 && !wearOut(sim, w); i++);
    expect(sim.state.wars).not.toContain(w);
    const past = sim.state.pastWars.at(-1)!;
    expect(past.winner).toBe('attacker');
    expect(past.seats.length).toBeGreaterThan(0);
    expect(sim.state.owner[strip]).toBe(a.id);
  });

  it('always ends in a peace conference, even when nobody holds anything', () => {
    for (const seed of ['f1', 'f2', 'f3', 'f4']) {
      const { sim, w, a, b } = war('claim', seed);
      a.exhaustion = b.exhaustion = 0.5;
      w.moved = sim.state.day - 200;
      for (let i = 0; i < 80 && !wearOut(sim, w); i++);
      const past = sim.state.pastWars.at(-1)!;
      expect(past.id).toBe(w.id);
      expect(past.winner).not.toBeNull();
      expect(past.seats.length).toBeGreaterThan(0);
    }
  });

  it('makes a worn-out loser give up land that nobody holds', () => {
    const { sim, w, a, b, strip } = war('claim');
    b.exhaustion = 0.7;
    b.warSupport = 0.1;
    for (let i = 0; i < 12; i++) sim.addDivision(a.id, 1, sim.capitalProvince(a));
    sim.count();
    w.moved = sim.state.day - 200;
    for (let i = 0; i < 80 && !wearOut(sim, w); i++);
    expect(sim.state.pastWars.at(-1)!.winner).toBe('attacker');
    expect(sim.state.owner[strip]).toBe(a.id);
  });

  it('leaves civil wars and risings alone', () => {
    const { sim, w, a } = war();
    w.goals[0].kind = 'free';
    a.exhaustion = 1;
    a.warSupport = 0;
    for (let i = 0; i < 40; i++) expect(wearOut(sim, w)).toBe(false);
  });
});
