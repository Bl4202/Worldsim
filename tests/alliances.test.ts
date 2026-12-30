import { describe, expect, it } from 'vitest';
import { blocMood, foundingRoom, MOST_ALLIANCES, partingChance, wantedAllies, wearyChance, windUpChance } from '../src/ai/diplomacy.ts';
import { COLLECTIVIST, LIBERAL, NATIONALIST } from '../src/content/ideologies.ts';
import { execute } from '../src/sim/commands.ts';
import { newRulers } from '../src/sim/systems/diplomacy.ts';
import { economy } from '../src/sim/systems/economy.ts';
import { alliesToCall } from '../src/sim/systems/war.ts';
import { start, yearLength } from './tinyGame.ts';

describe('the end of alliances', () => {
  const { sim } = start();
  const [a, b, c] = sim.living().map((n) => n.id);
  execute(sim, { type: 'foundFaction', nation: a, name: 'Test Pact', partner: b });
  const [pact] = sim.state.factions;
  execute(sim, { type: 'joinFaction', nation: c, faction: pact.id });
  const later = (years: number) => (sim.state.day = pact.since + Math.ceil(years * yearLength));
  const member = sim.nation(b);

  it('keeps a new alliance together', () => {
    sim.remember(b, a, -200);
    expect(partingChance(sim, member, pact, 0)).toBe(0);
    expect(windUpChance(sim, pact)).toBe(0);
  });

  it('lets a member who has fallen out with the leader go, although they are allies', () => {
    later(6);
    expect(partingChance(sim, member, pact, 2)).toBeGreaterThan(0);
    expect(partingChance(sim, sim.nation(a), pact, 2)).toBe(0);
  });

  it('is wound up sooner in quiet times', () => {
    later(11);
    sim.state.tension = 0;
    const quiet = windUpChance(sim, pact);
    sim.state.tension = 80;
    expect(quiet).toBeGreaterThan(windUpChance(sim, pact));
    expect(windUpChance(sim, pact)).toBeGreaterThan(0);
  });

  it('frees every member when it is dissolved', () => {
    expect(execute(sim, { type: 'dissolveFaction', faction: pact.id })).toBe(true);
    expect(sim.state.factions).toEqual([]);
    expect([a, b, c].map((n) => sim.nation(n).faction)).toEqual([-1, -1, -1]);
    expect(sim.state.log.at(-1)?.text).toBe('The Test Pact is dissolved.');
  });
});

describe('a call to arms', () => {
  const { sim } = start('calls');
  const [a, b, c] = sim.living().map((n) => n.id);
  execute(sim, { type: 'foundFaction', nation: b, name: 'Shield', partner: c });
  execute(sim, { type: 'declareWar', nation: a, on: b, goal: { kind: 'conquer', by: a, target: b, states: [] } });
  const [war] = sim.state.wars;

  it('is needed before an ally fights; until then it sends supplies', () => {
    expect(war.members.map((m) => m.nation)).not.toContain(c);
    sim.nation(c).stock[0] = 1000;
    sim.nation(b).stock[0] = 0;
    economy(sim, 5);
    expect(sim.nation(b).stock[0]).toBeGreaterThan(0);
  });

  it('is answered once or turned down for good', () => {
    sim.remember(c, b, 100);
    sim.remember(c, a, -100);
    const came = execute(sim, { type: 'callToArms', war: war.id, nation: b, ally: c });
    expect(war.asked).toEqual([c]);
    expect(war.members.some((m) => m.nation === c && !m.attacker)).toBe(came);
    expect(execute(sim, { type: 'callToArms', war: war.id, nation: b, ally: c })).toBe(false);
  });
});

describe('who is called', () => {
  const { sim } = start('whom');
  const [a, b, ...rest] = sim.living().map((n) => n.id);
  execute(sim, { type: 'foundFaction', nation: b, name: 'Wide Pact', partner: rest[0] });
  const [pact] = sim.state.factions;
  for (const n of rest.slice(1, 6)) execute(sim, { type: 'joinFaction', nation: n, faction: pact.id });
  execute(sim, { type: 'declareWar', nation: a, on: b, goal: { kind: 'conquer', by: a, target: b, states: [] } });
  const [war] = sim.state.wars;
  const allies = () => alliesToCall(sim, war, b);

  it('is everyone, when the side is not clearly the stronger', () => {
    expect(allies().length).toBeGreaterThan(2);
    sim.totals.army[b] = 0.5 * sim.totals.army[a];
    expect(wantedAllies(sim, war, b).sort()).toEqual(allies().sort());
  });

  it('is only those on the border of the enemy, when the side is well ahead', () => {
    sim.totals.army[b] = 10 * sim.totals.army[a] + 100;
    sim.totals.lost[b] = 0;
    for (let i = 0; i < 10; i++) {
      const called = wantedAllies(sim, war, b);
      expect(called.every((n) => sim.closeness(n, a) === 1)).toBe(true);
    }
  });

  it('shows in the history when it is answered', () => {
    for (const n of allies()) {
      sim.remember(n, b, 100);
      sim.remember(n, a, -100);
    }
    const ally = allies().find((n) => execute(sim, { type: 'callToArms', war: war.id, nation: b, ally: n }));
    expect(ally).toBeDefined();
    const entry = sim.state.log.findLast((e) => e.text.includes('answers the call'))!;
    expect(entry.weight).toBeGreaterThan(0);
  });
});

describe('leaving for a reason', () => {
  const { sim } = start('reasons');
  const [a, b, c, d] = sim.living().map((n) => n.id);
  execute(sim, { type: 'foundFaction', nation: a, name: 'Old Pact', partner: b });
  const [pact] = sim.state.factions;
  execute(sim, { type: 'joinFaction', nation: c, faction: pact.id });
  sim.nation(a).ideology = LIBERAL;
  const tries = (ideology: number, force: boolean) => {
    let left = 0;
    for (let i = 0; i < 40; i++) {
      if (sim.nation(b).faction !== pact.id) execute(sim, { type: 'joinFaction', nation: b, faction: pact.id });
      sim.nation(b).ideology = ideology;
      newRulers(sim, sim.nation(b), force);
      if (sim.nation(b).faction !== pact.id) left++;
    }
    return left;
  };

  it('is a fair chance, but no more, when a coup brings enemies of the leader’s camp to power', () => {
    const left = tries(NATIONALIST, true);
    expect(left).toBeGreaterThan(4);
    expect(left).toBeLessThan(22);
    expect(sim.state.log.some((e) => e.text.includes('leaves the Old Pact, now that the nationalists have seized power'))).toBe(true);
  });

  it('is rare when the voters only bring friends of the leader to power', () => {
    expect(tries(LIBERAL, false)).toBeLessThan(6);
  });

  it('can follow a change in the leader’s own camp', () => {
    sim.nation(c).ideology = COLLECTIVIST;
    let left = false;
    for (let i = 0; i < 60 && !left; i++) {
      if (sim.nation(c).faction !== pact.id) execute(sim, { type: 'joinFaction', nation: c, faction: pact.id });
      sim.nation(a).ideology = NATIONALIST;
      newRulers(sim, sim.nation(a), true);
      left = sim.nation(c).faction !== pact.id;
    }
    expect(left).toBe(true);
    expect(pact.ideology).toBe(NATIONALIST);
  });

  it('comes from weariness only to members dragged through others’ wars, not to those fighting for themselves', () => {
    if (sim.nation(b).faction !== pact.id) execute(sim, { type: 'joinFaction', nation: b, faction: pact.id });
    const member = sim.nation(b);
    member.exhaustion = 0.05;
    expect(wearyChance(sim, member, pact)).toBe(0);
    member.exhaustion = 0.3;
    expect(wearyChance(sim, member, pact)).toBeGreaterThan(0);
    expect(wearyChance(sim, sim.nation(a), pact)).toBe(0);
    execute(sim, { type: 'declareWar', nation: d, on: b, goal: { kind: 'conquer', by: d, target: b, states: [] } });
    if (sim.atWar(d, b)) expect(wearyChance(sim, member, pact)).toBe(0);
  });
});

describe('the number of alliances', () => {
  it('is small while the world is calm, and grows with its tension', () => {
    const calm = start('calm').sim.state.tension;
    expect(blocMood(calm)).toBeGreaterThan(0);
    expect(blocMood(calm)).toBeLessThan(0.4);
    expect(blocMood(25)).toBeGreaterThan(blocMood(calm));
    expect(blocMood(25)).toBeLessThan(0.4);
    expect(blocMood(50)).toBeGreaterThan(blocMood(25));
    expect(blocMood(100)).toBe(1);
  });

  it('leaves less room for a new one as the world fills up, and none at the most', () => {
    expect(MOST_ALLIANCES).toBe(10);
    expect(foundingRoom(0)).toBe(1);
    expect(foundingRoom(6)).toBeLessThan(foundingRoom(3));
    expect(foundingRoom(10)).toBe(0);
    expect(foundingRoom(15)).toBe(0);
  });
});
