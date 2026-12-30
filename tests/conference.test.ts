import { describe, expect, it } from 'vitest';
import { NATIONALIST } from '../src/content/ideologies.ts';
import { execute } from '../src/sim/commands.ts';
import { sign } from '../src/sim/systems/diplomacy.ts';
import { endWar, stateValue } from '../src/sim/systems/peace.ts';
import { type Goal, type Sim, type War } from '../src/sim/world.ts';
import { run, start } from './tinyGame.ts';

/** Two neighbours by land, the first the stronger, and a third nation that touches neither. */
function three(sim: Sim): [number, number, number] {
  for (const a of sim.living()) for (const b of sim.living()) {
    if (a === b || sim.closeness(a.id, b.id) !== 1 || sim.might(a.id) <= sim.might(b.id) || sim.statesOf[b.id].length < 4) continue;
    const c = sim.living().find((n) => n !== a && n !== b && sim.statesOf[n.id].length > 0 && sim.closeness(n.id, b.id) !== 1);
    if (c) return [a.id, b.id, c.id];
  }
  throw new Error('no three nations to try this with');
}
function fight(sim: Sim, a: number, b: number, goal: Pick<Goal, 'kind' | 'states'>, allies: number[] = []): War {
  expect(execute(sim, { type: 'declareWar', nation: a, on: b, goal: { ...goal, by: a, target: b } })).toBe(true);
  const war = sim.state.wars.find((w) => w.attacker === a && w.defender === b)!;
  // Only the nations the test names: worried neighbours may have stepped in.
  war.members = war.members.filter((m) => m.nation === a || m.nation === b);
  for (const c of allies) war.members.push({ nation: c, attacker: true, score: 0, deaths: 0, beaten: false });
  sim.refresh();
  return war;
}
const member = (war: War, n: number) => war.members.find((m) => m.nation === n)!;
const hold = (sim: Sim, s: number, nation: number) => {
  for (const p of sim.map.states[s].provinces) sim.setController(p, nation);
};
const pastOf = (sim: Sim, war: War) => sim.state.pastWars.find((p) => p.id === war.id)!;

describe('peace conferences', () => {
  it('lets the side leader take its war goal first, at half price', () => {
    const { sim } = start('goal');
    const [a, b, c] = three(sim);
    const goal = sim.statesOf[b].slice(0, 2);
    const prices = goal.map((s) => stateValue(sim, s));
    const war = fight(sim, a, b, { kind: 'conquer', states: goal }, [c]);
    member(war, c).score = 50;
    endWar(sim, war, 'attacker', true);
    const past = pastOf(sim, war);
    expect(past.seats[0].nation).toBe(a);
    expect(past.seats[0].goal).toBe(true);
    expect(past.seats.find((s) => s.nation === c)?.goal).toBe(false);
    const first = past.demands.find((d) => d.nation === a)!;
    expect(first.kind).toBe('goal');
    expect(Math.abs(first.cost - prices[goal.indexOf(first.states[0])] / 2)).toBeLessThan(0.06);
    for (const s of goal) expect(sim.state.owner[s]).toBe(a);
  });

  it('gives an ally only land that its own army holds', () => {
    let took = 0;
    for (const seed of ['held1', 'held2', 'held3', 'held4']) {
      const { sim } = start(seed);
      const [a, b, c] = three(sim);
      sim.nation(c).ideology = NATIONALIST;
      const [goal, ours, other] = sim.statesOf[b];
      hold(sim, goal, a);
      hold(sim, ours, c);
      const war = fight(sim, a, b, { kind: 'conquer', states: [goal] }, [c]);
      member(war, c).score = 200;
      endWar(sim, war, 'attacker', false);
      const past = pastOf(sim, war);
      const taken = past.demands.filter((d) => d.nation === c && (d.kind === 'land' || d.kind === 'goal')).flatMap((d) => d.states);
      expect(taken.every((s) => s === ours)).toBe(true);
      expect(sim.state.owner[other]).not.toBe(c);
      took += taken.length;
    }
    expect(took).toBeGreaterThan(0);
  });

  it('lets an ally that took no land ask the loser for reparations', () => {
    const { sim } = start('nothing');
    const [a, b, c] = three(sim);
    sim.nation(c).ideology = NATIONALIST;
    execute(sim, { type: 'watchPeace', watch: 'all' });
    const war = fight(sim, a, b, { kind: 'conquer', states: sim.statesOf[b].slice(0, 1) }, [c]);
    member(war, c).score = 100;
    endWar(sim, war, 'attacker', true);
    const conference = sim.state.conferences.find((o) => o.war === war)!;
    expect(conference.seats.find((s) => s.nation === c)!.points).toBeGreaterThan(1.5);
    for (let i = 0; i < 6 && !conference.demands.some((d) => d.nation === c); i++) execute(sim, { type: 'conference', war: war.id, finish: false });
    const asked = conference.demands.find((d) => d.nation === c)!;
    expect(asked.kind).toBe('reparations');
    expect(asked.text).toContain('took no land');
    expect(sim.state.treaties.some((t) => t.kind === 'reparations' && t.from === b && t.to === c)).toBe(true);
  });

  it('lets a loser pay several winners, but never more than 40% in all', () => {
    const { sim } = start('owed');
    const [a, b, c] = three(sim);
    expect(sign(sim, 'reparations', b, a, 8, 0.25)).toBe(0.25);
    expect(sign(sim, 'reparations', b, c, 8, 0.25)).toBe(0.15);
    expect(sign(sim, 'reparations', b, a, 8, 0.1)).toBe(0.1);
    const owed = sim.state.treaties.filter((t) => t.kind === 'reparations' && t.from === b);
    expect(owed.map((t) => t.to).sort()).toEqual([a, c].sort());
    expect(owed.reduce((sum, t) => sum + t.share, 0)).toBeLessThanOrEqual(0.4);
  });

  it('waits for the player, one demand at a time, when the player watches', () => {
    const { sim } = start('watch');
    const [a, b, c] = three(sim);
    execute(sim, { type: 'watchPeace', watch: 'big' });
    const war = fight(sim, a, b, { kind: 'conquer', states: sim.statesOf[b].slice(0, 2) }, [c]);
    endWar(sim, war, 'attacker', true);
    expect(sim.state.wars).not.toContain(war);
    expect(sim.state.conferences.map((o) => o.war.id)).toEqual([war.id]);
    expect(pastOf(sim, war)).toBeUndefined();
    expect(execute(sim, { type: 'conference', war: war.id, finish: false })).toBe(true);
    expect(sim.state.conferences[0].demands).toHaveLength(1);
    expect(execute(sim, { type: 'conference', war: war.id, finish: true })).toBe(true);
    expect(sim.state.conferences).toEqual([]);
    const past = pastOf(sim, war);
    expect(past.winner).toBe('attacker');
    expect(past.demands.length).toBeGreaterThan(1);
    expect(sim.state.log.at(-1)!.text).toContain(`The ${war.name} ends in victory`);
  });

  it('does not stop for a war of two nations unless told to', () => {
    const { sim } = start('two');
    const [a, b] = three(sim);
    execute(sim, { type: 'watchPeace', watch: 'big' });
    const goal = sim.statesOf[b][0];
    hold(sim, goal, a);
    const war = fight(sim, a, b, { kind: 'conquer', states: [goal] });
    endWar(sim, war, 'attacker', false);
    expect(sim.state.owner[goal]).toBe(a);
    expect(sim.state.conferences).toEqual([]);
    expect(pastOf(sim, war).demands.length).toBeGreaterThan(0);
  });

  it('ends a conference that nobody finishes by itself, without anything impossible', () => {
    const clock = start('patience');
    const { sim } = clock;
    const [a, b, c] = three(sim);
    execute(sim, { type: 'watchPeace', watch: 'all' });
    const war = fight(sim, a, b, { kind: 'conquer', states: sim.statesOf[b].slice(0, 2) }, [c]);
    endWar(sim, war, 'attacker', true);
    expect(sim.state.conferences).toHaveLength(1);
    expect(run(clock, 70)).toEqual([]);
    expect(sim.state.conferences.some((o) => o.war === war)).toBe(false);
    expect(pastOf(sim, war).demands.length).toBeGreaterThan(0);
  });

  it('keeps wars without a winner for the history too', () => {
    const { sim } = start('draw');
    const [a, b] = three(sim);
    const land = sim.statesOf[b].slice();
    const war = fight(sim, a, b, { kind: 'claim', states: land.slice(0, 1) });
    endWar(sim, war, null, false);
    const past = pastOf(sim, war);
    expect(past.winner).toBeNull();
    expect(past.demands).toEqual([]);
    expect(sim.statesOf[b]).toEqual(land);
  });
});
