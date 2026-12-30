import { describe, expect, it } from 'vitest';
import { localOdds } from '../src/ai/diplomacy.ts';
import { execute } from '../src/sim/commands.ts';
import { coupChance } from '../src/sim/systems/coup.ts';
import { die, endWar } from '../src/sim/systems/peace.ts';
import { canAttack, talks } from '../src/sim/systems/war.ts';
import { type Goal, NONE, type Sim } from '../src/sim/world.ts';
import { run, start, yearLength } from './tinyGame.ts';

/** Two neighbours by land. The first is the larger one, unless told otherwise. */
function pair(sim: Sim, larger = true): [number, number] {
  for (const a of sim.living()) for (const b of sim.living()) {
    if (a !== b && sim.closeness(a.id, b.id) === 1 && (sim.might(a.id) > sim.might(b.id)) === larger && sim.statesOf[b.id].length > 2) return [a.id, b.id];
  }
  throw new Error('no two nations touch');
}
function fight(sim: Sim, a: number, b: number, goal: Pick<Goal, 'kind' | 'states'>) {
  expect(execute(sim, { type: 'declareWar', nation: a, on: b, goal: { ...goal, by: a, target: b } })).toBe(true);
  return sim.state.wars.find((w) => w.attacker === a && w.defender === b)!;
}
const hold = (sim: Sim, s: number, nation: number) => {
  for (const p of sim.map.states[s].provinces) sim.setController(p, nation);
};

describe('peace', () => {
  it('can cost the loser money and most of its army, for some years', () => {
    const clock = start('humbled');
    const { sim } = clock;
    const [a, b] = pair(sim);
    const land = sim.statesOf[b].slice();
    endWar(sim, fight(sim, a, b, { kind: 'humble', states: [] }), 'attacker', false);
    expect(sim.statesOf[b]).toEqual(land);
    expect(sim.treaty('reparations', b)?.to).toBe(a);
    expect(sim.treaty('disarmed', b)?.to).toBe(a);
    const key = sim.map.states[sim.capitalState(sim.nation(b))].key;
    for (let i = 0; i < 20; i++) sim.addDivision(b, 1, key, 1, 0.4);
    const before = sim.army(b).length;
    expect(run(clock, yearLength, () => sim.fighting(b))).toEqual([]);
    if (!sim.fighting(b)) expect(sim.army(b).length).toBeLessThan(before);
    sim.state.treaties.forEach((t) => (t.until = sim.state.day));
    run(clock, 40);
    expect(sim.treaty('reparations', b)).toBeUndefined();
  });

  it('makes attackers who lose pay, more often than not', () => {
    let paid = 0;
    let settled = 0;
    for (const seed of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']) {
      const { sim } = start(seed);
      const [a, b] = pair(sim, false);
      endWar(sim, fight(sim, a, b, { kind: 'conquer', states: sim.statesOf[b].slice(0, 1) }), 'defender', true);
      if (!sim.nation(a).alive) continue;
      settled++;
      if (sim.treaty('reparations', a)?.to === b || sim.nation(a).overlord === b) paid++;
    }
    expect(settled).toBeGreaterThan(4);
    expect(paid / settled).toBeGreaterThan(0.5);
  });

  it('can free a people and leave the government of the loser in place', () => {
    const { sim } = start('freedom');
    const [a, b] = pair(sim);
    const victim = sim.living().find((n) => n.id !== a && n.id !== b && sim.statesOf[n.id].length > 0)!;
    const land = sim.statesOf[victim.id].slice();
    for (const s of land) sim.setOwner(s, b);
    sim.refresh();
    if (victim.alive) die(sim, victim, b);
    sim.count();
    const [leader, ideology] = [sim.nation(b).leader.name, sim.nation(b).ideology];
    endWar(sim, fight(sim, a, b, { kind: 'liberate', states: land }), 'attacker', false);
    expect(sim.nation(victim.id).alive).toBe(true);
    expect(sim.statesOf[victim.id]).toEqual(land);
    expect(sim.nation(b).leader.name).toBe(leader);
    expect(sim.nation(b).ideology).toBe(ideology);
    expect(sim.state.log.at(-1)!.text).toContain(`${victim.name} is a nation again`);
  });

  it('can make the loser a subject', () => {
    const { sim } = start('subject');
    const [a, b] = pair(sim);
    endWar(sim, fight(sim, a, b, { kind: 'puppet', states: [] }), 'attacker', true);
    expect(sim.nation(b).overlord).toBe(a);
  });

  it('comes soon after a small goal is reached, and takes no more than that', () => {
    const { sim } = start('strip');
    const [a, b] = pair(sim, false);
    const before = sim.statesOf[b].length;
    const goal = sim.statesOf[b].find((s) => sim.map.states[s].neighbors.some((t) => sim.state.owner[t] === a))!;
    const war = fight(sim, a, b, { kind: 'border', states: [goal] });
    war.members = war.members.filter((m) => m.nation === a || m.nation === b);
    sim.refresh();
    hold(sim, goal, a);
    sim.state.day += Math.round(0.2 * yearLength);
    for (let i = 0; i < 60 && sim.state.wars.includes(war); i++) talks(sim);
    expect(sim.state.wars).not.toContain(war);
    expect(sim.state.owner[goal]).toBe(a);
    expect(sim.statesOf[b].length).toBe(before - 1);
  });

  it('lets the side that holds land keep it when both are worn out', () => {
    const { sim } = start('stuck');
    const [a, b] = pair(sim);
    const war = fight(sim, a, b, { kind: 'conquer', states: sim.statesOf[b].slice() });
    const prize = sim.statesOf[b].filter((s) => s !== sim.capitalState(sim.nation(b)));
    for (const s of prize) hold(sim, s, a);
    war.moved = sim.state.day;
    sim.state.day += 2 * yearLength;
    for (const n of [a, b]) sim.nation(n).exhaustion = 0.4;
    for (let i = 0; i < 80 && sim.state.wars.includes(war); i++) talks(sim);
    expect(sim.state.wars).not.toContain(war);
    expect(sim.state.log.at(-1)!.text).toContain(`victory for ${sim.nation(a).name}`);
    expect(prize.some((s) => sim.state.owner[s] === a)).toBe(true);
  });
});

describe('a short war', () => {
  it('is declared with its reason', () => {
    const { sim } = start('reason');
    const [a, b] = pair(sim);
    const states = sim.statesOf[b].slice(0, 1);
    execute(sim, { type: 'declareWar', nation: a, on: b, goal: { kind: 'border', by: a, target: b, states, why: 'while it fights elsewhere' } });
    expect(sim.state.log.at(-1)!.text).toContain(`${sim.nation(a).name} declares war on ${sim.nation(b).name} while it fights elsewhere`);
  });

  it('looks better against someone who already fights elsewhere', () => {
    const { sim } = start('busy');
    const [a, b] = pair(sim, false);
    const calm = localOdds(sim, sim.nation(a), b);
    const other = sim.living().find((n) => n.id !== a && canAttack(sim, b, n.id))!;
    fight(sim, b, other.id, { kind: 'conquer', states: [] });
    expect(localOdds(sim, sim.nation(a), b)).toBeGreaterThan(calm);
  });
});

describe('a coup', () => {
  const plotters = (sim: Sim): [number, number] => {
    for (const a of sim.living()) for (const b of sim.living()) if (a.ideology !== b.ideology && a.overlord === NONE && b.overlord === NONE && (a.faction < 0 || a.faction !== b.faction)) return [a.id, b.id];
    throw new Error('everyone agrees');
  };

  it('costs power, and either changes the government or comes to light', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 24; i++) {
      const { sim } = start(`coup ${i}`);
      const [a, b] = plotters(sim);
      const [us, them] = [sim.nation(a), sim.nation(b)];
      us.power = 100;
      expect(execute(sim, { type: 'coup', nation: a, on: b })).toBe(false);
      us.power = 200;
      them.stability = 0.45;
      const view = sim.state.memory[b * sim.state.size + a];
      expect(execute(sim, { type: 'coup', nation: a, on: b })).toBe(true);
      expect(us.power).toBe(50);
      if (them.ideology === us.ideology) seen.add('success');
      else if (sim.fighting(b)) seen.add('civil war');
      else {
        seen.add('failure');
        expect(sim.state.memory[b * sim.state.size + a]).toBeLessThan(view);
      }
    }
    expect(seen).toContain('success');
    expect(seen).toContain('failure');
  });

  it('is easier in a weak country', () => {
    const { sim } = start();
    const n = sim.living()[0];
    n.stability = 0.8;
    const firm = coupChance(n, 0);
    n.stability = 0.2;
    expect(coupChance(n, 0)).toBeGreaterThan(firm);
  });
});

describe('allies overseas', () => {
  it('only plan voyages between ports on the same sea', () => {
    const { sim } = start();
    const { map, paths } = sim;
    const coast = [...Array(map.land).keys()].filter((p) => map.coastal[p]);
    expect(coast.every((p) => paths.water[p] > 0)).toBe(true);
    const zones = [...Array(map.waterEnd - map.land).keys()].map((i) => i + map.land);
    for (const z of zones.filter((_, i) => i % 7 === 0)) expect(paths.sail(zones[0], z) !== null).toBe(paths.water[z] === paths.water[zones[0]]);
  });

  it('ship an army to the front of a friend, and keep some of it at home', () => {
    for (const seed of ['ship 1', 'ship 2', 'ship 3']) {
      const clock = start(seed);
      const { sim } = clock;
      const { map, paths, state } = sim;
      const everyone = new Uint8Array(state.nations.length).fill(1);
      const land = paths.zones(state.controller, everyone);
      const home = (n: number) => sim.capitalProvince(sim.nation(n));
      const [a, b] = pair(sim);
      const friend = sim.living().find((n) => n.id !== a && land[home(n.id)] !== land[home(b)] && sim.closeness(n.id, a) !== 1 && sim.closeness(n.id, b) !== 1
        && sim.statesOf[n.id].some((s) => map.states[s].provinces.some((p) => map.coastal[p] && land[p] === land[home(n.id)])));
      if (!friend) continue;
      for (let i = 0; i < 12; i++) sim.addDivision(friend.id, 1, map.states[sim.capitalState(friend)].key, 1, 0.4);
      const war = fight(sim, a, b, { kind: 'conquer', states: sim.statesOf[b].slice() });
      // Only the friend comes to help: worried neighbours who stepped in would end the war before it sails.
      war.members = war.members.filter((m) => m.nation === a || m.nation === b || m.nation === friend.id);
      if (!war.members.some((m) => m.nation === friend.id)) war.members.push({ nation: friend.id, attacker: false, beaten: false, score: 0, deaths: 0 } as (typeof war.members)[number]);
      sim.refresh();
      let abroad = 0;
      run(clock, 90, () => {
        abroad = sim.army(friend.id).filter((d) => d.province < map.land && state.owner[map.stateOf[d.province]] === b).length;
        return abroad >= 3 || !state.wars.includes(war);
      });
      expect(abroad).toBeGreaterThanOrEqual(3);
      run(clock, 30);
      const army = sim.army(friend.id);
      expect(army.filter((d) => d.province < map.land && state.owner[map.stateOf[d.province]] === friend.id).length).toBeGreaterThanOrEqual(Math.floor(0.25 * army.length));
      return;
    }
    throw new Error('nobody lives overseas on the tiny world');
  });
});
