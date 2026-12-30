import { describe, expect, it } from 'vitest';
import { newAim, raiseStakes, rivalAlliance } from '../src/ai/warAims.ts';
import { NATIONALIST } from '../src/content/ideologies.ts';
import { problems } from '../src/sim/check.ts';
import { execute } from '../src/sim/commands.ts';
import { aimMet, greatMembers, isAllianceWar, isSmall, settle } from '../src/sim/systems/aims.ts';
import { goHome, helperTired } from '../src/sim/systems/separate.ts';
import { memberOf, talks, wars } from '../src/sim/systems/war.ts';
import type { GoalKind, Nation, Sim, War } from '../src/sim/world.ts';
import { start, yearLength } from './tinyGame.ts';

/** Two neighbours, the second of them with land to spare, and everyone else. */
function pair(sim: Sim): [Nation, Nation, Nation[]] {
  for (const a of sim.living()) {
    for (const b of sim.living()) {
      if (a !== b && sim.closeness(a.id, b.id) === 1 && sim.statesOf[b.id].length > 2 && sim.statesOf[a.id].length > 1) return [a, b, sim.living().filter((n) => n !== a && n !== b)];
    }
  }
  throw new Error('no two nations touch');
}

const strips = (sim: Sim, a: Nation, b: Nation) => sim.statesOf[b.id].filter((s) => s !== sim.capitalState(b) && sim.map.states[s].neighbors.some((t) => sim.state.owner[t] === a.id));

/** A war between two neighbours over land on their border, with `helpers` at the side of the attacked. */
function war(kind: GoalKind = 'claim', seed = 'aims', helpers = 0) {
  const { sim } = start(seed);
  const [a, b, others] = pair(sim);
  const land = strips(sim, a, b).slice(0, 1);
  if (land.length === 0) land.push(sim.statesOf[b.id].find((s) => s !== sim.capitalState(b))!);
  expect(execute(sim, { type: 'declareWar', nation: a.id, on: b.id, goal: { kind, by: a.id, target: b.id, states: kind === 'topple' ? [] : land } })).toBe(true);
  const w = sim.state.wars.at(-1)!;
  const side = others.slice(0, helpers);
  w.members = [memberOf(w, a.id)!, memberOf(w, b.id)!, ...side.map((n) => ({ nation: n.id, attacker: false, score: 0, deaths: 0, beaten: false, since: sim.state.day }))];
  sim.refresh();
  for (const n of [a, b, ...side]) [n.warSupport, n.exhaustion] = [0.9, 0];
  sim.count();
  return { sim, w, a, b, land, side, others };
}

const hold = (sim: Sim, states: number[], nation: number) => {
  for (const s of states) for (const p of sim.map.states[s].provinces) sim.setController(p, nation);
  sim.count();
};

/** Lets the talks of `days` go by, ten days at a time. */
const wait = (sim: Sim, w: War, days: number) => {
  for (let d = 0; d < days && sim.state.wars.includes(w); d += 10) {
    sim.state.day += 10;
    settle(sim, w);
  }
};

const twoPacts = (seed = 'pacts') => {
  const { sim } = start(seed);
  const [a, b, others] = pair(sim);
  execute(sim, { type: 'foundFaction', nation: a.id, name: 'North Pact', partner: others[0].id });
  execute(sim, { type: 'foundFaction', nation: b.id, name: 'South Pact', partner: others[1].id });
  const [north, south] = sim.state.factions;
  execute(sim, { type: 'joinFaction', nation: others[2].id, faction: north.id });
  execute(sim, { type: 'joinFaction', nation: others[3].id, faction: south.id });
  sim.count();
  return { sim, a, b, others, north, south };
};

describe('a war whose aim is won', () => {
  it('ends in peace on just those terms once the land has been held for some weeks', () => {
    const { sim, w, a, b, land, side } = war('claim', 'aims', 3);
    const other = sim.statesOf[b.id].find((s) => !land.includes(s) && s !== sim.capitalState(b))!;
    hold(sim, [...land, other], a.id);
    w.moved = sim.state.day;
    wait(sim, w, 20);
    expect(sim.state.wars).toContain(w);
    // Strong enough that the friends of the attacked see no point in going on.
    for (let i = 0; i < 20; i++) sim.addDivision(a.id, 1, sim.capitalProvince(a));
    sim.count();
    wait(sim, w, 200);
    expect(sim.state.wars).not.toContain(w);
    expect(sim.state.owner[land[0]]).toBe(a.id);
    expect(sim.state.owner[other]).toBe(b.id);
    expect(sim.holder(other)).toBe(b.id);
    for (const n of side) expect(sim.atWar(a.id, n.id)).toBe(false);
    expect(sim.state.log.some((e) => e.text.includes('holds what it went to war for and offers peace') && e.text.endsWith('agrees.'))).toBe(true);
    expect([...problems(sim)]).toEqual([]);
  });

  it('goes on while the friends of the attacked are clearly the stronger', () => {
    const { sim, w, a, land, side } = war('claim', 'aims', 3);
    hold(sim, land, a.id);
    for (const n of side) for (let i = 0; i < 40; i++) sim.addDivision(n.id, 1, sim.capitalProvince(n));
    sim.count();
    wait(sim, w, 200);
    expect(sim.state.wars).toContain(w);
    expect(sim.state.log.filter((e) => e.text.includes('offers peace in the')).length).toBe(1);
  });

  it('starts the count again when the land is lost', () => {
    const { sim, w, a, b, land } = war();
    hold(sim, land, a.id);
    settle(sim, w);
    expect(w.held?.attacker).toBe(true);
    hold(sim, land, b.id);
    settle(sim, w);
    expect(w.held).toBeUndefined();
  });

  it('brings down a government without taking the rest of the country', () => {
    const { sim, w, a, b } = war('topple', 'fall', 2);
    if (a.ideology === b.ideology) b.ideology = (a.ideology + 1) % 4;
    expect(aimMet(sim, w, w.goals[0])).toBe(false);
    const before = sim.statesOf[b.id].length;
    b.beaten = memberOf(w, b.id)!.beaten = true;
    sim.refresh();
    expect(aimMet(sim, w, w.goals[0])).toBe(true);
    for (let i = 0; i < 20; i++) sim.addDivision(a.id, 1, sim.capitalProvince(a));
    sim.count();
    wait(sim, w, 200);
    expect(sim.state.wars).not.toContain(w);
    expect(b.ideology).toBe(a.ideology);
    expect(b.alive && !b.beaten).toBe(true);
    expect(sim.statesOf[b.id].length).toBe(before);
  });
});

describe('a small border war', () => {
  it('draws in only one or two neighbours, where a conquest draws in many', () => {
    const came = (kind: GoalKind) => {
      let sum = 0;
      for (const seed of ['s1', 's2', 's3', 's4', 's5', 's6']) {
        const { sim, w, a, b, others } = war(kind, seed);
        execute(sim, { type: 'foundFaction', nation: b.id, name: 'Shield', partner: others[0].id });
        for (const n of others.slice(1)) execute(sim, { type: 'joinFaction', nation: n.id, faction: sim.state.factions[0].id });
        for (const n of others) {
          sim.remember(n.id, a.id, -100);
          execute(sim, { type: 'callToArms', war: w.id, nation: b.id, ally: n.id });
        }
        const helpers = w.members.length - 2;
        if (kind === 'border') expect(helpers).toBeLessThan(5);
        sum += helpers;
      }
      return sum;
    };
    expect(came('conquer')).toBeGreaterThan(2 * came('border'));
  });

  it('can grow when more is at stake, and then those who stayed out can be called again', () => {
    const { sim, w, a, b, others: [ally, friend] } = war('border', 'grow');
    expect(isSmall(w)).toBe(true);
    w.asked = [ally.id];
    // An ally of the attacker goes to war with an ally of the attacked: that makes it one larger war.
    execute(sim, { type: 'foundFaction', nation: a.id, name: 'Ours', partner: ally.id });
    execute(sim, { type: 'foundFaction', nation: b.id, name: 'Theirs', partner: friend.id });
    expect(execute(sim, { type: 'declareWar', nation: ally.id, on: friend.id, goal: { kind: 'conquer', by: ally.id, target: friend.id, states: [] } })).toBe(true);
    expect(sim.state.wars).toEqual([w]);
    expect(isSmall(w)).toBe(false);
  });
});

describe('those who only came to help', () => {
  it('tire of a war, much sooner when many of their people die', () => {
    const { sim, w, a, b, side: [c] } = war('conquer', 'help', 2);
    expect(helperTired(sim, w, c.id)).toBe(0);
    sim.state.day += Math.round(0.2 * yearLength);
    const calm = helperTired(sim, w, c.id);
    expect(calm).toBeGreaterThan(0);
    expect(calm).toBeLessThan(0.35);
    memberOf(w, c.id)!.deaths = 0.004 * sim.totals.people[c.id];
    expect(helperTired(sim, w, c.id)).toBeGreaterThan(0.35);
    // The two whose war it is have nowhere to go.
    for (const n of [a, b]) expect(helperTired(sim, w, n.id)).toBe(0);
  });

  it('go home once their friend has surrendered, and nobody forgets their dead', () => {
    const { sim, w, a, b, side } = war('conquer', 'fallen', 2);
    sim.state.day += Math.round(0.12 * yearLength);
    const before = helperTired(sim, w, side[0].id);
    b.beaten = memberOf(w, b.id)!.beaten = true;
    sim.refresh();
    expect(helperTired(sim, w, side[0].id)).toBeGreaterThan(before + 0.35);
    memberOf(w, side[0].id)!.deaths = 5000;
    goHome(sim, w, side.map((n) => n.id));
    expect(w.gone).toEqual([0, 5000]);
    expect(w.members.map((m) => m.nation)).toEqual([a.id, b.id]);
    expect(sim.pact('truce', a.id, side[0].id)).toBeDefined();
    expect(sim.state.log.at(-1)!.text).toContain(`go home from the ${w.name}, now that ${b.name} has surrendered.`);
  });
});

describe('a great war', () => {
  it('gives those who carry it aims of their own', () => {
    const { sim, w, a, side } = war('claim', 'great', 6);
    for (const n of side.slice(3)) memberOf(w, n.id)!.attacker = true;
    const [, , , ...rest] = sim.living().filter((n) => !memberOf(w, n.id));
    for (const n of rest) w.members.push({ nation: n.id, attacker: true, score: 0, deaths: 0, beaten: false });
    for (const n of sim.living()) if (!memberOf(w, n.id)) w.members.push({ nation: n.id, attacker: false, score: 0, deaths: 0, beaten: false });
    sim.refresh();
    sim.count();
    expect(w.members.length).toBeGreaterThanOrEqual(10);
    settle(sim, w);
    expect(w.great).toBe(sim.state.day);
    sim.state.day++;
    raiseStakes(sim);
    const goals = w.goals.length;
    for (const c of sim.queue.splice(0)) execute(sim, c);
    expect(w.goals.length).toBeGreaterThan(goals);
    expect(w.goals.some((g) => memberOf(w, g.by)?.attacker === false)).toBe(true);
    // Nobody asks for the same thing twice, or fights someone on its own side.
    for (const g of w.goals) expect(memberOf(w, g.by)!.attacker).not.toBe(memberOf(w, g.target)!.attacker);
    expect(newAim(sim, w, a)?.target).not.toBe(w.goals.find((g) => g.by === a.id)!.target);
  });
});

describe('an alliance war', () => {
  it('brings in every member of both alliances, each to break up the other', () => {
    const { sim, a, b, others, north, south } = twoPacts();
    const goal = { kind: 'alliance' as const, by: a.id, target: b.id, states: [], alliance: { id: south.id, name: south.name } };
    expect(execute(sim, { type: 'declareWar', nation: others[0].id, on: b.id, goal: { ...goal, by: others[0].id } })).toBe(false);
    expect(execute(sim, { type: 'declareWar', nation: a.id, on: b.id, goal })).toBe(true);
    const [w] = sim.state.wars;
    expect(isAllianceWar(w)).toBe(true);
    for (const n of north.members) expect(memberOf(w, n)?.attacker).toBe(true);
    for (const n of south.members) expect(memberOf(w, n)?.attacker).toBe(false);
    expect(w.goals.map((g) => g.alliance?.name).sort()).toEqual(['North Pact', 'South Pact']);
    expect(w.name).toBe('War of the North Pact and the South Pact');
    expect([...problems(sim)]).toEqual([]);
  });

  it('goes on until the great members of one side have surrendered, and dissolves their alliance', () => {
    const { sim, a, b, others, north, south } = twoPacts();
    for (const n of others.slice(4)) execute(sim, { type: 'joinFaction', nation: n.id, faction: south.id });
    execute(sim, { type: 'declareWar', nation: a.id, on: b.id, goal: { kind: 'alliance', by: a.id, target: b.id, states: [] } });
    const [w] = sim.state.wars;
    talks(sim);
    expect(sim.state.wars).toContain(w);
    const great = greatMembers(sim, w, south.id);
    expect(great[0]).toBe(b.id);
    for (const id of great) {
      hold(sim, sim.statesOf[id], a.id);
      sim.count();
    }
    wars(sim);
    for (const id of great) expect(sim.nation(id).beaten).toBe(true);
    // The lesser members still stand, but the alliance has lost what held it up.
    expect(south.members.some((id) => !sim.nation(id).beaten)).toBe(true);
    settle(sim, w);
    expect(sim.state.wars).not.toContain(w);
    expect(sim.state.factions).toEqual([north]);
    expect(sim.state.pastWars.at(-1)!.demands.some((d) => d.kind === 'dissolve')).toBe(true);
    expect([...problems(sim)]).toEqual([]);
  });

  it('wears its members out more slowly', () => {
    const { sim, a, b, others, south } = twoPacts();
    execute(sim, { type: 'declareWar', nation: a.id, on: b.id, goal: { kind: 'alliance', by: a.id, target: b.id, states: [] } });
    const [w] = sim.state.wars;
    sim.state.day += Math.round(0.3 * yearLength);
    const helper = south.members.find((id) => id !== b.id)!;
    expect(others.some((n) => n.id === helper)).toBe(true);
    const sworn = helperTired(sim, w, helper);
    w.goals = [{ kind: 'conquer', by: a.id, target: b.id, states: [] }];
    expect(sworn).toBeLessThan(0.5 * helperTired(sim, w, helper));
  });

  it('is only for leaders who dislike a rival alliance that theirs can beat', () => {
    const { sim, a, b, north, south } = twoPacts('rivals');
    expect(rivalAlliance(sim, sim.nation(north.members[1]))).toBeNull();
    sim.remember(a.id, b.id, -100);
    a.ideology = NATIONALIST;
    for (const id of north.members) for (let i = 0; i < 30; i++) sim.addDivision(id, 1, sim.capitalProvince(sim.nation(id)));
    sim.count();
    if (south.members.length < 3) execute(sim, { type: 'joinFaction', nation: sim.living().find((n) => n.faction < 0)!.id, faction: south.id });
    expect(rivalAlliance(sim, a)?.alliance?.name).toBe('South Pact');
    expect(rivalAlliance(sim, b)).toBeNull();
  });
});
