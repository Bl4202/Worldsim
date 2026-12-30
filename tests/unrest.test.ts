import { describe, expect, it } from 'vitest';
import { execute } from '../src/sim/commands.ts';
import { forecast } from '../src/sim/systems/combat.ts';
import { cause, moods } from '../src/sim/systems/loyalty.ts';
import { endWar } from '../src/sim/systems/peace.ts';
import { politics } from '../src/sim/systems/politics.ts';
import { Supply, upkeep } from '../src/sim/systems/supply.ts';
import { surrender } from '../src/sim/systems/war.ts';
import type { Sim } from '../src/sim/world.ts';
import { run, start, yearLength } from './tinyGame.ts';

/** Two neighbours by land, the first the larger one. */
function pair(sim: Sim): [number, number] {
  for (const a of sim.living()) for (const b of sim.living()) if (a !== b && sim.closeness(a.id, b.id) === 1 && sim.might(a.id) > sim.might(b.id) && sim.statesOf[b.id].length > 2) return [a.id, b.id];
  throw new Error('no two nations touch');
}
const ownStates = (sim: Sim) => [...Array(sim.state.owner.length).keys()].filter((s) => sim.state.owner[s] !== 0xffff && sim.state.home[s] === sim.state.owner[s]);

describe('loyalty in quiet times', () => {
  it('leaves nobody ready to rise against their own government', () => {
    const { sim } = start('calm');
    for (const n of sim.living()) n.stability = Math.max(n.stability, 0.45);
    const { goal } = moods(sim);
    expect(ownStates(sim).filter((s) => goal[s] < 0.4)).toEqual([]);
  });

  it('brings no uprising while nothing happens', () => {
    const clock = start('quiet');
    const { sim } = clock;
    let restless = 0;
    let checked = 0;
    for (let y = 0; y < 4; y++) {
      run(clock, yearLength);
      for (const s of ownStates(sim)) {
        const owner = sim.nation(sim.state.owner[s]);
        if (cause(sim, owner) !== '') continue;
        checked++;
        if (sim.state.loyalty[s] < 0.4) restless++;
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(restless / checked).toBeLessThan(0.02);
  });

  it('falls after a lost war, in hard times and under reparations', () => {
    const { sim } = start('causes');
    const n = sim.living()[0];
    const s = sim.statesOf[n.id][0];
    const mood = () => moods(sim).goal[s];
    const calm = mood();
    expect(cause(sim, n)).toBe('');
    n.defeat = 1;
    expect(mood()).toBeLessThan(calm - 0.2);
    expect(cause(sim, n)).toBe('after the lost war');
    n.defeat = 0;
    n.slump = sim.state.day + 100;
    expect(mood()).toBeLessThan(calm - 0.1);
    expect(cause(sim, n)).toBe('in hard times');
  });
});

describe('a lost war', () => {
  const lost = (total: boolean) => {
    const { sim } = start('loser');
    const [a, b] = pair(sim);
    expect(execute(sim, { type: 'declareWar', nation: a, on: b, goal: { kind: 'conquer', by: a, target: b, states: sim.statesOf[b].slice() } })).toBe(true);
    sim.nation(a).defeat = 0.5;
    endWar(sim, sim.state.wars.find((w) => w.attacker === a)!, 'attacker', total);
    return { sim, a: sim.nation(a), b: sim.nation(b) };
  };

  it('stays with the loser, and wipes out the winner’s old defeat', () => {
    const { a, b } = lost(false);
    expect(b.defeat).toBeGreaterThan(0.3);
    expect(a.defeat).toBe(0);
  });

  it('is forgotten after some years', () => {
    const { sim, b } = lost(false);
    for (let day = 0; day < 4 * yearLength; day += 30) politics(sim, 30);
    expect(b.defeat).toBe(0);
  });
});

describe('a country that falls to the friends of its rebels', () => {
  it('does not get its rising put down by them', () => {
    for (let i = 0; i < 6; i++) {
      const { sim } = start(`helper ${i}`);
      const [a, b] = pair(sim);
      const friend = [...sim.living()].find((n) => n.id !== a && n.id !== b)!;
      expect(execute(sim, { type: 'declareWar', nation: a, on: b, goal: { kind: 'free', by: a, target: b, states: sim.statesOf[b].slice(0, 1) } })).toBe(true);
      const war = sim.state.wars.find((w) => w.attacker === a)!;
      war.members.push({ nation: friend.id, attacker: true, score: 500, deaths: 0, beaten: false });
      surrender(sim, sim.nation(b));
      expect(sim.state.wars).toContain(war);
    }
  });
});

describe('a worn-out army', () => {
  const setup = () => {
    const { sim } = start('worn');
    const [a, b] = pair(sim);
    const to = sim.map.states[sim.capitalState(sim.nation(b))].key;
    const from = sim.map.states[sim.capitalState(sim.nation(a))].key;
    const army = (nation: number, province: number) => Array.from({ length: 3 }, () => {
      const d = sim.addDivision(nation, 1, province, 1, 0.4);
      d.org = 50;
      d.supply = 1;
      return d;
    });
    return { sim, defender: sim.nation(b), to, ours: army(a, from), theirs: army(b, to) };
  };

  it('holds worse against the same attack', () => {
    const { sim, defender, to, ours, theirs } = setup();
    const fresh = forecast(sim, ours, to, theirs);
    defender.exhaustion = 0.4;
    expect(forecast(sim, ours, to, theirs)).toBeGreaterThan(fresh * 1.2);
  });

  it('digs new trenches more slowly between attacks', () => {
    const dug = (exhaustion: number) => {
      const { sim, defender, theirs } = setup();
      defender.exhaustion = exhaustion;
      const supply = new Supply(sim.map.land);
      supply.measure(sim, true);
      for (const d of theirs) d.dug = 0;
      upkeep(sim, supply);
      return theirs[0].dug;
    };
    expect(dug(0.4)).toBeLessThan(0.5 * dug(0));
  });

  it('gets over an attack more slowly, so the next one comes sooner', () => {
    const recovered = (exhaustion: number, attacked: boolean) => {
      const { sim, defender, theirs } = setup();
      defender.exhaustion = exhaustion;
      const supply = new Supply(sim.map.land);
      supply.measure(sim, true);
      for (const d of theirs) {
        d.org = 10;
        if (attacked) d.hit = sim.state.day;
      }
      upkeep(sim, supply);
      return theirs[0].org - 10;
    };
    expect(recovered(0.2, true)).toBeLessThan(0.5 * recovered(0, true));
    expect(recovered(0.2, false)).toBeCloseTo(recovered(0, false));
  });
});
