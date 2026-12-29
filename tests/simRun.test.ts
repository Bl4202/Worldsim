import { describe, expect, it } from 'vitest';
import { fingerprint, problems } from '../src/sim/check.ts';
import { reportOf, frameOf, UNIT_SIZE } from '../src/sim/report.ts';
import { game, run, start, yearLength } from './tinyGame.ts';

describe('a world that runs by itself', () => {
  const first = start('one');
  const found = run(first, 12 * yearLength);

  it('goes through twelve years without anything impossible', () => {
    expect(found).toEqual([]);
    expect(first.sim.state.day).toBe((1936 + 12) * yearLength);
  });

  it('makes the same history again from the same seed, and another one from another seed', () => {
    const [same, other] = [start('one'), start('two')];
    for (const clock of [same, other]) clock.advance(first.sim.now);
    expect(fingerprint(same.sim)).toBe(fingerprint(first.sim));
    expect(same.sim.state.log).toEqual(first.sim.state.log);
    expect(fingerprint(other.sim)).not.toBe(fingerprint(first.sim));
  });

  it('writes down what happens, in order', () => {
    const { log } = first.sim.state;
    expect(log.length).toBeGreaterThan(5);
    for (let i = 1; i < log.length; i++) {
      expect(log[i].id).toBeGreaterThan(log[i - 1].id);
      expect(log[i].day).toBeGreaterThanOrEqual(log[i - 1].day);
    }
    for (const e of log) {
      expect(e.text).toMatch(/^\S.*[.!]$/);
      expect(e.text).not.toMatch(/undefined|null|NaN|\[object/);
    }
  });

  it('grows its people and industry', () => {
    const { state } = first.sim;
    const sum = (list: ArrayLike<number>) => Array.from(list).reduce((a, b) => a + b, 0);
    expect(sum(state.population)).toBeGreaterThan(sum(state.startPopulation));
    expect(sum(state.civilian) + sum(state.military)).toBeGreaterThan(0);
  });

  it('can be copied to another thread and reported to the screen', () => {
    const { sim } = first;
    const frame = structuredClone(frameOf(sim));
    expect(frame.units).toHaveLength(sim.state.divisions.size * UNIT_SIZE);
    const alive = sim.living()[0].id;
    const report = structuredClone(reportOf(sim, 3, alive, []));
    expect(report.nations).toHaveLength(sim.state.nations.length);
    expect(report.log).toHaveLength(sim.state.log.length - 3);
    expect(report.opinions!.list).toHaveLength(sim.living().length - 1);
    for (const o of report.opinions!.list) expect(o.reasons.reduce((n, r) => n + r.value, 0)).toBe(o.ours);
  });
});

describe('the search for impossible things', () => {
  it('starts clean and notices mistakes', () => {
    const { sim } = start();
    expect([...problems(sim)]).toEqual([]);
    sim.state.population[0] = -5;
    sim.state.controller[game.states[game.nations[0].states[0]].provinces[0]] = 1;
    sim.nation(2).stock[0] = NaN;
    const [d] = sim.state.divisions.values();
    d.org = -1;
    expect([...problems(sim)].length).toBeGreaterThanOrEqual(4);
  });
});
