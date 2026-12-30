import { describe, expect, it } from 'vitest';
import { DIVISIONS } from '../src/content/forces.ts';
import { LIBERAL, NATIONALIST } from '../src/content/ideologies.ts';
import { NameMaker } from '../src/gen/names.ts';
import { People } from '../src/gen/people.ts';
import { NameFitter } from '../src/mapbuild/gameWorld.ts';
import { Grid } from '../src/mapbuild/grid.ts';
import { LINK } from '../src/mapbuild/links.ts';
import { groupUnits } from '../src/render/unitLayer.ts';
import { lonLatToVec } from '../src/shared/geo.ts';
import { Rng } from '../src/shared/rng.ts';
import { execute } from '../src/sim/commands.ts';
import { battles, forecast } from '../src/sim/systems/combat.ts';
import { arrivals } from '../src/sim/systems/movement.ts';
import { Supply, upkeep } from '../src/sim/systems/supply.ts';
import { frameOf } from '../src/sim/report.ts';
import type { Clock } from '../src/sim/clock.ts';
import { civilWar, revive } from '../src/sim/systems/unrest.ts';
import { die } from '../src/sim/systems/peace.ts';
import { armies } from '../src/ai/army.ts';
import { NONE, type Sim } from '../src/sim/world.ts';
import { game, run, start, terrain, yearLength } from './tinyGame.ts';

/** Two neighbours by land, the first with the larger army. */
function rivals(sim: Sim): [number, number] {
  for (const a of sim.living()) for (const b of sim.living()) if (a !== b && sim.closeness(a.id, b.id) === 1 && sim.might(a.id) >= sim.might(b.id)) return [a.id, b.id];
  throw new Error('no two nations touch');
}
/** Starts a war for all of a neighbour's land, with a strong army on the attacker's side. */
function invade(clock: Clock): [number, number] {
  const { sim } = clock;
  const [a, b] = rivals(sim);
  const key = sim.map.states[sim.capitalState(sim.nation(a))].key;
  for (let i = 0; i < 40; i++) sim.addDivision(a, 1, key, 1, 0.4);
  sim.nation(a).stock = [60_000, 3_000, 500, 100];
  sim.queue.push({ type: 'declareWar', nation: a, on: b, goal: { kind: 'conquer', by: a, target: b, states: sim.statesOf[b].slice() } });
  return [a, b];
}

/**
 * A war with every army sent home, and two places that face each other across the border: one of the attacker on one side,
 * one of the defender on the other. Nothing moves unless the test moves it, because no whole day passes.
 */
function faceOff(seed: string) {
  const clock = start(seed);
  const { sim } = clock;
  const [a, b] = invade(clock);
  clock.hour();
  for (const d of [...sim.state.divisions.values()]) sim.removeDivision(d);
  const { map } = sim;
  for (let p = 0; p < map.land; p++) {
    if (sim.state.controller[p] !== a) continue;
    for (let k = map.first[p]; k < map.first[p + 1]; k++) {
      const q = map.neighbor[k];
      if (map.kind[k] !== LINK.land || sim.state.controller[q] !== b) continue;
      const army = (nation: number, province: number, count: number) => Array.from({ length: count }, () => {
        const d = sim.addDivision(nation, 1, province, 1, 0.4);
        d.org = 58;
        return d;
      });
      const hours = (most: number, until: () => boolean = () => false) => {
        for (let h = 0; h < most && !until(); h++) {
          arrivals(sim);
          battles(sim);
          sim.state.hour++;
        }
      };
      return { sim, a, b, p, q, army, hours };
    }
  }
  throw new Error('no border by land');
}

describe('battles', () => {
  it('are forecast to fail one against one, and to succeed with several', () => {
    const { sim, a, b, p, q, army } = faceOff('forecast');
    const defenders = army(b, q, 1);
    const attackers = army(a, p, 4);
    expect(forecast(sim, attackers.slice(0, 1), q, defenders)).toBeLessThan(1);
    expect(forecast(sim, attackers, q, defenders)).toBeGreaterThan(1.6);
    expect(forecast(sim, attackers, q, [])).toBe(Infinity);
  });

  it('come out as forecast, and only those sent forward take the ground', () => {
    const { sim, a, b, p, q, army, hours } = faceOff('support');
    army(b, q, 1);
    const [first, ...rest] = army(a, p, 4);
    execute(sim, { type: 'move', nation: a, units: [first.id], to: q });
    execute(sim, { type: 'move', nation: a, units: rest.map((d) => d.id), to: q, support: true });
    hours(2000, () => sim.state.controller[q] === a);
    expect(sim.state.controller[q]).toBe(a);
    expect(first.province).toBe(q);
    for (const d of rest) {
      expect(d.province).toBe(p);
      expect(d.path).toEqual([]);
    }
  });

  it('are not joined on the strength of those who are being called off', () => {
    const { sim, a, b, p, q, army, hours } = faceOff('called off');
    const [weak] = army(b, q, 1);
    weak.org = 40;
    const [losing, fresh] = army(a, p, 2);
    // Both together could win, but the one who would be left cannot.
    expect(forecast(sim, [losing, fresh], q, sim.units[q])).toBeGreaterThan(1.9);
    expect(forecast(sim, [fresh], q, sim.units[q])).toBeLessThan(1.3);
    execute(sim, { type: 'move', nation: a, units: [losing.id], to: q });
    hours(1);
    sim.state.battles[0].odds = 0.3;
    sim.queue.length = 0;
    armies(sim, new Supply(sim.map.land));
    const orders = sim.queue.filter((c) => 'units' in c && c.nation === a);
    expect(orders.filter((c) => c.type === 'halt').flatMap((c) => c.units)).toEqual([losing.id]);
    expect(orders.filter((c) => c.type === 'move' && c.to === q && c.units.includes(fresh.id))).toEqual([]);
  });

  it('give the defender no rest while they last', () => {
    const { sim, a, b, p, q, army, hours } = faceOff('rest');
    const [defender] = army(b, q, 1);
    execute(sim, { type: 'move', nation: a, units: army(a, p, 3).map((d) => d.id), to: q });
    hours(30);
    const worn = defender.org;
    expect(worn).toBeLessThan(58);
    const supply = new Supply(sim.map.land);
    supply.measure(sim, true);
    upkeep(sim, supply);
    expect(defender.org).toBeLessThanOrEqual(worn);
  });
});

describe('defence', () => {
  it('is harder to break when dug in, and on its own land', () => {
    const { sim, a, b, p, q, army } = faceOff('ground');
    const defenders = army(b, q, 2);
    const attackers = army(a, p, 4);
    const open = forecast(sim, attackers, q, defenders);
    for (const d of defenders) d.dug = 1;
    const dug = forecast(sim, attackers, q, defenders);
    expect(dug).toBeLessThan(open);
    sim.state.owner[sim.map.stateOf[q]] = a;
    expect(forecast(sim, attackers, q, defenders)).toBeGreaterThan(dug);
  });

  it('is prepared by whoever sees an attack coming', () => {
    const after = (plotted: boolean) => {
      const clock = start('warning');
      const { sim } = clock;
      const [a, b] = rivals(sim);
      sim.nation(b).stock = [20_000, 1_000, 0, 0];
      if (plotted) sim.nation(a).plot = { goal: { kind: 'conquer', by: a, target: b, states: sim.statesOf[b].slice() }, until: sim.state.day + 9999 };
      expect(sim.threats(b)).toEqual(plotted ? [a] : []);
      expect(run(clock, 120)).toEqual([]);
      const { map, state } = sim;
      const borders = (province: number) => {
        for (let k = map.first[province]; k < map.first[province + 1]; k++) if (map.kind[k] <= LINK.strait && state.controller[map.neighbor[k]] === a) return true;
        return false;
      };
      const own = sim.army(b);
      return { divisions: own.length, watching: own.filter((d) => d.province < map.land && borders(d.province)).length };
    };
    const [calm, warned] = [after(false), after(true)];
    expect(warned.divisions).toBeGreaterThan(calm.divisions);
    expect(warned.watching).toBeGreaterThan(calm.watching);
  });

  it('gets help from neighbours who fear the attacker', () => {
    const clock = start('help');
    const { sim } = clock;
    const [a, b] = rivals(sim);
    for (const o of sim.living()) {
      if (o.id === a || o.id === b) continue;
      sim.remember(o.id, a, -80);
      sim.remember(o.id, b, 80);
    }
    invade(clock);
    clock.hour();
    const [war] = sim.state.wars;
    const helpers = war.members.filter((m) => !m.attacker && m.nation !== b);
    expect(helpers.length).toBeGreaterThan(0);
    expect(sim.state.log.at(-1)!.text).toContain(sim.nation(helpers[0].nation).name);
  });
});

describe('war', () => {
  // A large army usually wins, though not in every world.
  const clock = start('war');
  const { sim } = clock;
  const [a, b] = invade(clock);
  const before = sim.statesOf[b].length;
  const found = run(clock, 1);

  it('begins with a declaration', () => {
    expect(sim.atWar(a, b)).toBe(true);
    expect(sim.state.log.some((e) => e.kind === 'war' && e.text.startsWith(`${sim.nation(a).name} declares war on ${sim.nation(b).name}`))).toBe(true);
  });

  it('is fought in battles, takes land and ends in a peace that moves the border', () => {
    let battles = 0;
    let occupied = 0;
    found.push(...run(clock, 5 * yearLength, () => {
      battles = Math.max(battles, sim.state.battles.length);
      sim.state.controller.forEach((n, p) => n === a && sim.state.owner[sim.map.stateOf[p]] === b && occupied++);
      return !sim.state.wars.some((w) => w.attacker === a);
    }));
    expect(found).toEqual([]);
    expect(battles).toBeGreaterThan(0);
    expect(occupied).toBeGreaterThan(0);
    expect(sim.atWar(a, b)).toBe(false);
    expect(sim.statesOf[b].length).toBeLessThan(before);
    expect(sim.state.log.some((e) => e.kind === 'peace' && /victory/.test(e.text))).toBe(true);
    expect(sim.nation(a).deaths).toBeGreaterThan(0);
  });

  it('cannot start again while the truce lasts', () => {
    if (!sim.nation(b).alive) return;
    expect(execute(sim, { type: 'declareWar', nation: a, on: b, goal: { kind: 'conquer', by: a, target: b, states: [] } })).toBe(false);
  });

  it('ends without a winner when someone orders peace, and all go home', () => {
    const other = start('stop');
    const [x, y] = invade(other);
    run(other, 40);
    const war = other.sim.state.wars.find((w) => w.attacker === x)!;
    const states = other.sim.statesOf[y].slice();
    other.sim.queue.push({ type: 'makePeace', war: war.id, winner: null });
    expect(run(other, 2)).toEqual([]);
    expect(other.sim.atWar(x, y)).toBe(false);
    expect(other.sim.statesOf[y]).toEqual(states);
    for (const s of states) for (const p of game.states[s].provinces) expect(other.sim.state.controller[p]).toBe(y);
  });
});

describe('commands', () => {
  it('only work for living nations, their own troops and laws they can pay', () => {
    const { sim } = start();
    const [a, b] = rivals(sim);
    const foreign = sim.army(b)[0];
    expect(execute(sim, { type: 'halt', nation: a, units: [foreign.id] })).toBe(false);
    expect(execute(sim, { type: 'move', nation: a, units: [foreign.id], to: 0 })).toBe(false);
    expect(execute(sim, { type: 'build', nation: a, kind: 'civilian', state: sim.statesOf[b][0] })).toBe(false);
    sim.nation(a).power = 10;
    expect(execute(sim, { type: 'law', nation: a, law: 'economy', level: 1 })).toBe(false);
    sim.nation(a).power = 500;
    expect(execute(sim, { type: 'law', nation: a, law: 'economy', level: 1 })).toBe(true);
    expect(sim.nation(a).economy).toBe(1);
    sim.nation(a).alive = false;
    expect(execute(sim, { type: 'train', nation: a, kind: 1, days: 10 })).toBe(false);
  });
});

describe('alliances', () => {
  const { sim } = start();
  const [a, b, c, d] = sim.living().map((n) => n.id);

  it('are founded by two, joined and left, and fall apart with fewer', () => {
    expect(execute(sim, { type: 'foundFaction', nation: a, name: 'Test Pact', partner: b })).toBe(true);
    const [pact] = sim.state.factions;
    expect(pact).toMatchObject({ leader: a, members: [a, b], color: 0 });
    expect(execute(sim, { type: 'joinFaction', nation: c, faction: pact.id })).toBe(true);
    expect(execute(sim, { type: 'leaveFaction', nation: a })).toBe(true);
    expect([b, c]).toContain(pact.leader);
    execute(sim, { type: 'leaveFaction', nation: b });
    expect(sim.state.factions).toEqual([]);
    expect(sim.nation(c).faction).toBe(-1);
  });

  it('get the first colour that is free', () => {
    execute(sim, { type: 'foundFaction', nation: a, name: 'First', partner: b });
    execute(sim, { type: 'foundFaction', nation: c, name: 'Second', partner: d });
    expect(sim.state.factions.map((f) => f.color)).toEqual([0, 1]);
    execute(sim, { type: 'leaveFaction', nation: a });
    execute(sim, { type: 'foundFaction', nation: b, name: 'Third', partner: a });
    expect(sim.state.factions.map((f) => f.color)).toEqual([1, 0]);
  });
});

describe('rebellion', () => {
  it('splits a nation in two that fight until one rules', () => {
    const clock = start('split');
    const { sim } = clock;
    const n = [...sim.living()].sort((x, y) => sim.statesOf[y.id].length - sim.statesOf[x.id].length)[0];
    const all = sim.statesOf[n.id].length;
    const count = sim.state.nations.length;
    expect(civilWar(sim, n, n.ideology === LIBERAL ? NATIONALIST : LIBERAL)).toBe(true);
    const rebels = sim.state.nations[count];
    expect(rebels.rebelOf).toBe(n.id);
    expect(sim.atWar(rebels.id, n.id)).toBe(true);
    // Neither side starts without a chance.
    const worth = (id: number) => sim.army(id).reduce((sum, d) => sum + DIVISIONS[d.kind].worth * d.strength, 0);
    expect(worth(rebels.id) / worth(n.id)).toBeGreaterThan(0.6);
    expect(worth(n.id) / worth(rebels.id)).toBeGreaterThan(0.6);
    expect(sim.statesOf[n.id].length + sim.statesOf[rebels.id].length).toBe(all);
    expect(rebels.color).not.toEqual(n.color);
    expect(run(clock, 6 * yearLength, () => !sim.atWar(rebels.id, n.id))).toEqual([]);
    expect(sim.atWar(rebels.id, n.id)).toBe(false);
  });

  it('brings back a nation that was wiped out', () => {
    const clock = start('back');
    const { sim } = clock;
    const [a, b] = rivals(sim);
    const land = sim.statesOf[b].slice();
    for (const s of land) sim.setOwner(s, a);
    sim.refresh();
    if (sim.nation(b).alive) die(sim, sim.nation(b), a);
    sim.count();
    expect(sim.nation(b).alive).toBe(false);
    expect(sim.state.home[land[0]]).toBe(b);
    revive(sim, b, [land[0]], LIBERAL);
    expect(sim.nation(b).alive).toBe(true);
    expect(sim.statesOf[b]).toEqual([land[0]]);
    expect(run(clock, 30)).toEqual([]);
  });
});

describe('ways', () => {
  const { sim } = start();
  const { map, paths } = sim;
  const links = (p: number) => Array.from({ length: map.first[p + 1] - map.first[p] }, (_, i) => map.first[p] + i);
  const touch = (a: number, b: number) => links(a).find((l) => map.neighbor[l] === b);

  it('over land go from neighbour to neighbour', () => {
    const own = sim.statesOf[rivals(sim)[0]].flatMap((s) => map.states[s].provinces);
    const way = paths.route(own[0], own.at(-1)!, sim.state.controller, sim.open(rivals(sim)[0]));
    if (!way) return;
    let at = own[0];
    for (const p of way) {
      expect(touch(at, p)).toBeDefined();
      expect(p).toBeLessThan(map.land);
      at = p;
    }
    expect(at).toBe(own.at(-1));
  });

  it('by sea go from zone to zone and never over land', () => {
    const zones = Array.from({ length: map.waterEnd - map.land }, (_, i) => map.land + i);
    const way = zones.map((z) => paths.sail(zones[0], z)).reduce((a, b) => ((b?.length ?? 0) > (a?.length ?? 0) ? b : a))!;
    expect(way.length).toBeGreaterThan(3);
    expect(way[0]).toBe(zones[0]);
    for (let i = 1; i < way.length; i++) expect(map.kind[touch(way[i - 1], way[i])!]).toBe(LINK.sea);
  });
});

describe('names', () => {
  it('sound like the examples and stay the same for the same dice', () => {
    const maker = new NameMaker(['Karlund', 'Karsten', 'Marlund', 'Harsten', 'Larkund', 'Sundmark', 'Marsten', 'Landrum', 'Tharkund', 'Rundsten']);
    const make = () => { const rng = new Rng('dice'); return Array.from({ length: 30 }, () => maker.make(rng, 4, 9)); };
    expect(make()).toEqual(make());
    for (const n of make()) expect(n).toMatch(/^[A-Z][a-z]{2,10}$/);
    expect(new Set(make()).size).toBeGreaterThan(8);
  });

  it('give every leader a first and a last name', () => {
    const people = new People(game);
    const rng = new Rng('leaders');
    for (let i = 0; i < 20; i++) {
      const l = people.leader(rng, i % game.states.length, 1936 * yearLength, yearLength);
      expect(l.name).toMatch(/^\S+ \S+/);
      const age = (1936 * yearLength - l.born) / yearLength;
      expect(age).toBeGreaterThan(20);
      expect(age).toBeLessThan(90);
      expect(new Set(l.traits).size).toBe(l.traits.length);
    }
  });

  it('are placed on the map the same way as when the world was built', () => {
    const fitter = new NameFitter(game.cells, game.provinces, new Grid(game.width, game.height, terrain.radiusKm));
    for (const n of game.nations) {
      expect(fitter.nation(n.name, n.states.flatMap((s) => game.states[s].provinces), n.states.flatMap((s) => game.states[s].cities.map((c) => game.cities[c])))).toEqual(n.label);
    }
  });
});

describe('counters on the map', () => {
  const { sim } = start();
  const { units } = frameOf(sim);
  const { center, land, state } = game.provinces;
  const vec = Array.from({ length: center.length / 2 }, (_, p) => lonLatToVec(center[p * 2], center[p * 2 + 1]));

  it('stand for every division once, one for each nation and place', () => {
    for (const [closeness, place] of [[0, Int32Array.from(vec, (_, p) => p)], [1, Int32Array.from(vec, (_, p) => (p < land ? state[p] : land + p))]] as const) {
      const groups = groupUnits(units, vec, place, land, closeness, () => true);
      expect(groups.reduce((n, g) => n + g.count, 0)).toBe(sim.state.divisions.size);
      expect(new Set(groups.map((g) => g.key)).size).toBe(groups.length);
      for (const g of groups) {
        expect(Math.hypot(...g.at)).toBeCloseTo(1, 5);
        expect(g.org).toBeCloseTo(1, 5);
        expect(g.atSea).toBe(false);
      }
    }
  });

  it('leave out the nations that nobody asked for', () => {
    const groups = groupUnits(units, vec, Int32Array.from(vec, (_, p) => p), land, 0, (n) => n === 1);
    expect(groups.length).toBeGreaterThan(0);
    expect(groups.every((g) => g.nation === 1)).toBe(true);
  });
});

describe('dead nations', () => {
  it('own nothing', () => expect(start().sim.state.owner.every((n) => n === NONE || n < game.nations.length)).toBe(true));
});
