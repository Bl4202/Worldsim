import { describe, expect, it } from 'vitest';
import type { Live } from '../src/app/store.ts';
import type { War } from '../src/sim/world.ts';
import { capitulation, goalText, sideCapitulation } from '../src/ui/panels/wars.ts';

const live = { nations: [{ lost: 0, holds: 0.6 }, { lost: 0.3, holds: 0.6 }, { lost: 0.9, holds: 0.6 }] } as unknown as Live;
const member = (nation: number, attacker: boolean, beaten = false) => ({ nation, attacker, beaten, score: 0, deaths: 0 });
const war = { members: [member(0, true), member(1, false), member(2, false, true)] } as War;
const name = (n: number) => `N${n}`;

describe('the war window', () => {
  it('counts capitulation up to the point of giving up', () => {
    expect(capitulation(1, false, live)).toBeCloseTo(0.5);
    expect(capitulation(2, false, live)).toBe(0.99);
    expect(capitulation(0, true, live)).toBe(1);
  });

  it('weighs a side by the people of its members', () => {
    expect(sideCapitulation(war, false, live, [1, 3e6, 1e6])).toBeCloseTo(0.625);
    expect(sideCapitulation(war, true, live, [1, 1, 1])).toBe(0);
  });

  it('puts war goals into words', () => {
    const state = (s: number) => `S${s}`;
    expect(goalText({ kind: 'claim', by: 0, target: 1, states: [1, 2] }, name, state)).toBe('wants to take S1 and S2 from N1');
    expect(goalText({ kind: 'conquer', by: 0, target: 1, states: [1, 2, 3, 4, 5, 6] }, name, state)).toBe('wants to conquer S1, S2, S3, S4 and 2 more of N1');
    expect(goalText({ kind: 'topple', by: 0, target: 2, states: [] }, name, state)).toBe('wants to replace the government of N2');
  });
});
