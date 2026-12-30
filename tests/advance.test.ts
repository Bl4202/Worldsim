import { describe, expect, it } from 'vitest';
import { DIVISIONS } from '../src/content/forces.ts';
import { LINK } from '../src/mapbuild/links.ts';
import { arrivals, sendTo } from '../src/sim/systems/movement.ts';
import { declareWar } from '../src/sim/systems/war.ts';
import { start } from './tinyGame.ts';

describe('a breakthrough', () => {
  it('costs organisation for each undefended enemy province it takes', () => {
    const { sim } = start();
    const { map, state } = sim;
    let from = -1;
    let to = -1;
    for (let p = 0; p < map.land && from < 0; p++) {
      for (let k = map.first[p]; k < map.first[p + 1]; k++) {
        const q = map.neighbor[k];
        if (map.kind[k] !== LINK.land || q >= map.land || state.controller[p] === state.controller[q]) continue;
        if (state.controller[p] >= state.nations.length || state.controller[q] >= state.nations.length) continue;
        [from, to] = [p, q];
        break;
      }
    }
    const [us, them] = [state.controller[from], state.controller[to]];
    expect(declareWar(sim, us, them, { kind: 'conquer', by: us, target: them, states: [] })).toBe(true);
    for (const d of [...state.divisions.values()]) sim.removeDivision(d);
    const d = sim.addDivision(us, 1, from);
    d.org = DIVISIONS[1].org;
    expect(sendTo(sim, d, to, false)).toBe(true);
    while (d.province !== to) {
      state.hour++;
      arrivals(sim);
    }
    expect(state.controller[to]).toBe(us);
    expect(d.org).toBeCloseTo(0.7 * DIVISIONS[1].org);
  });
});
