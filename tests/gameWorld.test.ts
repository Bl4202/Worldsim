import { describe, expect, it } from 'vitest';
import { MAP_MODES, type PaintSource, SCALES, classOf, mapMode, paintAreas } from '../src/app/mapModes.ts';
import { nationFacts, rankOf, stateNeighbors } from '../src/app/worldFacts.ts';
import { RESOURCES, shareOut, startingEconomy } from '../src/mapbuild/economy.ts';
import { buildGameWorld } from '../src/mapbuild/gameWorld.ts';
import { findPieces, Grid, NONE } from '../src/mapbuild/grid.ts';
import { LINK } from '../src/mapbuild/links.ts';
import { fitName, tangentPlane } from '../src/mapbuild/nameFit.ts';
import { provinceCount } from '../src/mapbuild/provinces.ts';
import { buildFrom, checkGameWorld } from '../tools/checkWorld.ts';
import { makeTestWorld } from '../tools/makeTestWorld.ts';

const { terrain, data, game } = await buildFrom(new Blob([await makeTestWorld({ width: 512, seed: 3, nations: 10 })]), 'test.twc');
const { provinces, states, nations, cities, cells, rivers } = game;
const grid = new Grid(game.width, game.height, terrain.radiusKm);
const economy = startingEconomy(game, 1936);
const sum = (list: ArrayLike<number>) => Array.from(list).reduce((a, b) => a + b, 0);

describe('game map', () => {
  it.each(Object.entries(checkGameWorld(terrain, data, game)))('%s', (_, problems) => expect(problems).toEqual([]));

  it('would notice mistakes', () => {
    const wrong = structuredClone(game);
    wrong.states[0].provinces.pop();
    wrong.cells[terrain.heightKm.findIndex((h) => h <= 0)] = 0;
    wrong.nations[1].capital = 0;
    wrong.provinces.links.kind[5] ^= 1;
    const broken = Object.values(checkGameWorld(terrain, data, wrong)).filter((problems) => problems.length > 0);
    expect(broken.length).toBeGreaterThanOrEqual(4);
  });

  it('is the same every time', () => {
    expect(buildGameWorld(terrain, data)).toEqual(game);
  });

  it('uses the names that the player gave in TWC', () => {
    expect(nations[1].name).toBe('Old Harbour');
    expect(cities[0].name).toBe('New Name');
  });

  it('cuts a nation without regions into states, named after their cities', () => {
    const last = nations.at(-1)!;
    expect(last.states.length).toBeGreaterThan(0);
    const names = new Set(data.regions.map((r) => r.name));
    for (const s of last.states) expect(names).not.toContain(states[s].name);
    const capitalState = states[cities[last.capital].state];
    expect(capitalState.name).toBe(cities[capitalState.cities[0]].name);
  });

  it('keeps land that nobody claimed as wilderness', () => {
    const wild = states.filter((s) => s.nation === NONE);
    expect(wild.length).toBeGreaterThan(0);
    for (const s of wild) expect(s.kind).toBe('wilderness');
  });

  it('cuts provinces to a useful size', () => {
    const areas = [...provinces.areaKm2.subarray(0, provinces.land)].sort((a, b) => a - b);
    const median = areas[areas.length >> 1];
    expect(median).toBeGreaterThan(5_000);
    expect(median).toBeLessThan(18_000);
    expect(areas.at(-1)!).toBeLessThan(60_000);
  });

  it('makes every sea zone one connected area', () => {
    const zones = Uint16Array.from(cells, (p) => (p >= provinces.land && p < provinces.land + provinces.sea ? p : NONE));
    expect(findPieces(grid, zones, false).areaKm2).toHaveLength(provinces.sea);
  });

  it('lets every river end at the coast or in another river', () => {
    const point = (i: number) => rivers.points.subarray(i * 3, i * 3 + 2).join();
    const all = new Map<string, number>();
    for (let i = 0; i < rivers.points.length / 3; i++) all.set(point(i), (all.get(point(i)) ?? 0) + 1);
    expect(rivers.start.length).toBeGreaterThan(5);
    for (let r = 0; r + 1 < rivers.start.length; r++) {
      const end = rivers.start[r + 1] - 1;
      const [x, y] = [rivers.points[end * 3] * game.width, rivers.points[end * 3 + 1] * game.height].map(Math.floor);
      const atCoast = [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => cells[(y + dy) * game.width + ((x + dx + game.width) % game.width)] >= provinces.land));
      expect(atCoast || all.get(point(end))! > 1).toBe(true);
    }
    expect(provinces.links.kind).toContain(LINK.river);
  });

  it('gives neighbouring nations different colours', () => {
    const facts = nationFacts(game, economy);
    facts.forEach((f, n) => {
      for (const m of f.landNeighbors) expect(Math.hypot(...nations[n].color.map((c, k) => c - nations[m].color[k]))).toBeGreaterThan(20);
    });
  });
});

describe('names on the map', () => {
  const area = new Grid(720, 360, 6371);
  const patch = (inside: (x: number, y: number) => boolean) => {
    const list: number[] = [];
    for (let y = 100; y < 260; y++) for (let x = 200; x < 520; x++) if (inside(x, y)) list.push(y * 720 + x);
    return list;
  };
  const options = { min: 0.001, max: 0.2, stretch: 1.5 };

  it('lie level in a wide area and fill it', () => {
    const name = fitName(patch((x, y) => x >= 300 && x < 400 && y >= 170 && y < 190), 6, area, options);
    expect(Math.abs(name.angle)).toBeLessThan(0.1);
    expect(name.lon).toBeCloseTo(-5, -1);
    expect(name.lat).toBeCloseTo(0, -1);
    const width = (50 * Math.PI) / 180;
    expect(name.length).toBeGreaterThan(0.75 * width);
    expect(name.length).toBeLessThan(width);
  });

  it('follow an area that runs diagonally', () => {
    const name = fitName(patch((x, y) => Math.abs(x - 360 - (y - 180)) < 8 && Math.abs(y - 180) < 40), 6, area, options);
    expect(name.angle).toBeGreaterThan(0.5);
    expect(name.angle).toBeLessThan(1.1);
  });

  it('keep a readable size in the smallest area', () => {
    expect(fitName([180 * 720 + 360], 6, area, options).size).toBe(options.min);
  });

  it('never lie steeper than allowed', () => {
    const tall = patch((x, y) => x >= 350 && x < 370 && y >= 130 && y < 230);
    expect(Math.abs(fitName(tall, 6, area, options).angle)).toBeGreaterThan(1.3);
    expect(Math.abs(fitName(tall, 6, area, { ...options, tilt: Math.PI / 4 }).angle)).toBeLessThan(Math.PI / 4 + 0.05);
  });

  it('keep clear of the places they should avoid', () => {
    const wide = patch((x, y) => x >= 280 && x < 440 && y >= 140 && y < 220);
    const open = fitName(wide, 6, area, options);
    const box = { lon: open.lon, lat: open.lat, west: 0.08, east: 0.08, south: 0.08, north: 0.08 };
    const moved = fitName(wide, 6, area, { ...options, avoid: [box] });
    const plane = tangentPlane(moved.lon, moved.lat);
    for (let k = 0; k <= 20; k++) {
      const along = (k / 20 - 0.5) * moved.length;
      const [lon, lat] = plane.place(along * Math.cos(moved.angle), along * Math.sin(moved.angle));
      const [dx, dy] = [(lon - box.lon) * (Math.PI / 180), (lat - box.lat) * (Math.PI / 180)];
      expect(Math.abs(dx) > box.east - 0.01 || Math.abs(dy) > box.north - 0.01).toBe(true);
    }
  });
});

describe('economy', () => {
  it('shares out whole numbers without losing any', () => {
    expect(shareOut(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(shareOut(10, [3, 0, 1])).toEqual([8, 0, 2]);
    expect(shareOut(10, [5, 1, 1], [3, 9, 9])).toEqual([3, 4, 3]);
    expect(shareOut(10, [1, 1], [2, 3])).toEqual([2, 3]);
    expect(shareOut(3, [0, 0])).toEqual([0, 0]);
  });

  it('grows with the years', () => {
    const [early, middle, late] = [1850, 1936, 2010].map((year) => startingEconomy(game, year));
    const industry = (e: typeof early) => sum(e.civilian) + sum(e.military) + sum(e.dockyards);
    expect(sum(early.population)).toBeLessThan(sum(middle.population));
    expect(sum(middle.population)).toBeLessThan(sum(late.population));
    expect(industry(early)).toBeLessThanOrEqual(industry(middle));
    expect(industry(middle)).toBeLessThanOrEqual(industry(late));
    expect(sum(early.resources)).toBeLessThan(sum(late.resources));
  });

  it('gives every nation people and its capital the most weight', () => {
    nations.forEach((n) => {
      expect(sum(n.states.map((s) => economy.population[s]))).toBeGreaterThan(1_000);
      expect(economy.victoryPoints[n.capital]).toBeGreaterThanOrEqual(5);
    });
  });
});

describe('facts about nations', () => {
  const facts = nationFacts(game, economy);

  it('add up to the world', () => {
    const owned = states.map((s, i) => (s.nation === NONE ? 0 : economy.population[i]));
    expect(sum(facts.map((f) => f.people))).toBeCloseTo(sum(owned), 0);
    expect(sum(facts.map((f) => f.factories))).toBe(sum(economy.civilian) + sum(economy.military) + sum(economy.dockyards));
  });

  it('list neighbours both ways, by land or over water but not both', () => {
    expect(facts.some((f) => f.landNeighbors.length > 0)).toBe(true);
    facts.forEach((f, n) => {
      for (const m of f.landNeighbors) expect(facts[m].landNeighbors).toContain(n);
      for (const m of f.seaNeighbors) expect(facts[m].seaNeighbors).toContain(n);
      expect(f.landNeighbors.filter((m) => f.seaNeighbors.includes(m))).toEqual([]);
    });
  });

  it('rank from 1 for the largest', () => {
    const ranks = facts.map((_, n) => rankOf(facts, n, 'people')).sort((a, b) => a - b);
    expect(ranks).toEqual(nations.map((_, i) => i + 1));
  });

  it('find the states around a state', () => {
    const crowded = states.findIndex((_, s) => stateNeighbors(game, s).length > 2);
    for (const other of stateNeighbors(game, crowded)) expect(stateNeighbors(game, other)).toContain(crowded);
  });
});

describe('map modes', () => {
  const source: PaintSource = { game, economy, resource: 'steel', live: null, opinions: null, controller: null };

  it.each(MAP_MODES.filter((m) => m.base === 'areas').map((m) => m.id))('%s colours every land province', (id) => {
    const colors = paintAreas(id, source).areas;
    expect(colors).toHaveLength(provinceCount(provinces) * 4);
    for (let p = 0; p < provinces.land; p++) expect(colors[p * 4 + 3]).toBeGreaterThan(0);
  });

  it('shows the colour of the owner on the political map', () => {
    const colors = paintAreas('political', source).areas;
    nations.forEach((n) => expect([...colors.subarray(states[n.states[0]].provinces[0] * 4)].slice(0, 3)).toEqual(n.color));
  });

  it('gives land that a foreign army holds its colour, striped with that of the owner', () => {
    const controller = Uint16Array.from({ length: provinces.land }, (_, p) => states[provinces.state[p]].nation);
    const taken = states[nations[0].states[0]].provinces[0];
    controller[taken] = 1;
    const { areas, stripes } = paintAreas('political', { ...source, controller });
    expect([...areas.subarray(taken * 4, taken * 4 + 4)]).toEqual([...nations[1].color, 255]);
    expect([...stripes.subarray(taken * 4, taken * 4 + 4)]).toEqual([...nations[0].color, 255]);
    expect(stripes.reduce((n, v, i) => n + (i % 4 === 3 && v > 0 ? 1 : 0), 0)).toBe(1);
    expect(paintAreas('wealth', { ...source, controller }).stripes.every((v) => v === 0)).toBe(true);
  });

  it('sorts amounts into the right class', () => {
    expect(SCALES.population.limits).toHaveLength(SCALES.population.colors.length);
    expect([0, 0.9, 1, 249, 250, 9_000].map((v) => classOf(SCALES.population, v))).toEqual([0, 0, 1, 5, 6, 6]);
    expect(classOf(SCALES.industry, 0)).toBe(-1);
  });

  it('knows every mode by its id', () => {
    for (const m of MAP_MODES) expect(mapMode(m.id)).toBe(m);
    expect(RESOURCES).toContain('steel');
  });
});
