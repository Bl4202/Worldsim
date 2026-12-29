/** Checks that a finished TWC world becomes a sound game map: node tools/checkWorld.ts Forma2.twc */
import { openAsBlob } from 'node:fs';
import { basename } from 'node:path';
import { BlobSource } from '../src/import/byteSource.ts';
import { loadNations, type NationData } from '../src/import/nationData.ts';
import { TwcFile } from '../src/import/twcReader.ts';
import { loadTerrain, type TerrainData } from '../src/import/worldData.ts';
import { startingEconomy } from '../src/mapbuild/economy.ts';
import { buildGameWorld, type GameWorld } from '../src/mapbuild/gameWorld.ts';
import { NONE } from '../src/mapbuild/grid.ts';
import { LINK } from '../src/mapbuild/links.ts';
import { tangentPlane } from '../src/mapbuild/nameFit.ts';
import { provinceCount } from '../src/mapbuild/provinces.ts';
import { columnOfLon, rowOfLat } from '../src/shared/geo.ts';

const CAPITALS = [4, 6];

/** Every rule a game map must follow, with a line for each place that breaks it. */
const RULES: Record<string, (terrain: TerrainData, data: NationData, game: GameWorld) => Iterable<string>> = {
  *'every land cell is in one land province, all other cells are in a sea zone or lake'({ heightKm }, _, { cells, provinces }) {
    const count = provinceCount(provinces);
    const used = new Uint8Array(count);
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] >= count || heightKm[i] > 0 !== cells[i] < provinces.land) yield `cell ${i} is in province ${cells[i]}`;
      else used[cells[i]] = 1;
    }
    for (let p = 0; p < count; p++) if (!used[p]) yield `province ${p} has no cells`;
  },

  *'every province is in exactly one state'(_, __, { provinces, states }) {
    const times = new Uint8Array(provinces.land);
    for (const [s, state] of states.entries()) {
      if (state.provinces.length === 0) yield `state ${state.name} has no provinces`;
      for (const p of state.provinces) {
        times[p]++;
        if (provinces.state[p] !== s) yield `province ${p} is listed in ${state.name} but belongs to state ${provinces.state[p]}`;
      }
    }
    for (let p = 0; p < provinces.land; p++) if (times[p] !== 1) yield `province ${p} is in ${times[p]} states`;
    for (let p = provinces.land; p < provinceCount(provinces); p++) if (provinces.state[p] !== NONE) yield `water ${p} is in a state`;
  },

  *'every state belongs to one nation, or to nobody'(_, __, { states, nations }) {
    for (const [s, state] of states.entries()) {
      if (state.nation !== NONE && !nations[state.nation]?.states.includes(s)) yield `${state.name} is missing from its nation`;
    }
    const listed = nations.flatMap((n) => n.states).length;
    if (listed !== states.filter((s) => s.nation !== NONE).length) yield `nations list ${listed} states`;
  },

  *'nations and states cover the same land as in TWC'(_, { nationMap, regionMap, nations, regions }, { cells, provinces, states, nations: ours }) {
    const nationName = new Map(nations.map((n) => [n.id, n.name]));
    const region = new Map(regions.map((r) => [r.id, r]));
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] >= provinces.land) continue;
      const state = states[provinces.state[cells[i]]];
      const owner = nationName.get(nationMap[i]);
      if (ours[state.nation]?.name !== owner) yield `cell ${i} belongs to ${owner}, but the game gives it to ${ours[state.nation]?.name}`;
      const wanted = owner ? region.get(regionMap?.[i] ?? 0) : undefined;
      if (wanted && (wanted.name !== state.name || wanted.kind !== state.kind)) yield `cell ${i} is in ${wanted.name}, but the game puts it in ${state.name}`;
    }
  },

  *'names, governments and capitals match TWC'(_, { nations, cities }, { nations: ours, cities: ourCities }) {
    if (ours.length !== nations.length) yield `${ours.length} nations instead of ${nations.length}`;
    for (const [n, { id, name, government }] of nations.entries()) {
      if (ours[n].name !== name || ours[n].government !== government) yield `${name} became ${ours[n].name}, ${ours[n].government}`;
      const wanted = cities.filter((c) => c.nation === id && CAPITALS.includes(c.tier)).map((c) => c.name);
      const capital = ourCities[ours[n].capital]?.name;
      if (wanted.length > 0 && !wanted.includes(capital)) yield `the capital of ${name} is ${capital} instead of ${wanted.join(' or ')}`;
    }
  },

  *'every city is in the nation, state and province where it lies'(_, { cities, nations }, { cities: ours, cells, provinces, states }) {
    for (const [i, c] of cities.entries()) {
      const { name, province, state, nation } = ours[i];
      if (name !== c.name || province !== cells[c.cell] || provinces.state[province] !== state) yield `${c.name} is in the wrong place`;
      if (nations[nation]?.id !== c.nation) yield `${c.name} is in ${nations[nation]?.name}`;
      if (!states[state].cities.includes(i)) yield `${states[state].name} does not list ${c.name}`;
    }
  },

  *'neighbours agree about every border'(_, __, { provinces }) {
    const { links, land, sea } = provinces;
    for (let p = 0; p < provinceCount(provinces); p++) {
      for (let n = links.first[p]; n < links.first[p + 1]; n++) {
        const [q, kind] = [links.neighbor[n], links.kind[n]];
        let back = links.first[q];
        while (back < links.first[q + 1] && links.neighbor[back] !== p) back++;
        if (p === q || back === links.first[q + 1] || links.kind[back] !== kind || links.km[back] !== links.km[n]) yield `${p} and ${q} disagree`;
        const [a, b] = [Math.min(p, q), Math.max(p, q)];
        const expected = a >= land ? kind === LINK.sea : b >= land ? kind === LINK.coast : kind <= LINK.strait;
        if (!expected || b >= land + sea) yield `the border of ${p} and ${q} has the wrong kind`;
      }
    }
  },

  *'the name of every nation lies on its own land or on water'(_, __, { nations, states, provinces, cells, width, height }) {
    for (const [n, { name, label }] of nations.entries()) {
      const plane = tangentPlane(label.lon, label.lat);
      let abroad = 0;
      for (let k = 0; k <= 20; k++) {
        const along = (k / 20 - 0.5) * label.length * 0.94;
        const [lon, lat] = plane.place(along * Math.cos(label.angle), along * Math.sin(label.angle));
        const p = cells[rowOfLat(lat, height) * width + columnOfLon(lon, width)];
        if (p < provinces.land && states[provinces.state[p]].nation !== n) abroad++;
      }
      // Very small nations need more room than they have.
      if (abroad > 5 && label.size > 0.0045) yield `${name} is written ${abroad * 5}% across other nations`;
    }
  },

  *'people, factories and mines add up'(_, __, game) {
    for (const year of [1850, 1936, 2050]) {
      const e = startingEconomy(game, year);
      for (const [s, { name, cities }] of game.states.entries()) {
        const inCities = cities.reduce((sum, c) => sum + e.cityPopulation[c], 0);
        if (!(e.population[s] >= inCities - 1)) yield `${year}: ${name} has ${e.population[s]} people, but ${inCities} in its cities`;
        const used = e.civilian[s] + e.military[s] + e.dockyards[s];
        if (used > e.slots[s]) yield `${year}: ${name} has ${used} factories on ${e.slots[s]} sites`;
        if (e.dockyards[s] > 0 && !game.states[s].provinces.some((p) => game.provinces.coastal[p])) yield `${year}: ${name} has dockyards without a coast`;
      }
    }
  },
};

/** The problems found for every rule: at most five lines each, then how many more there are. */
export function checkGameWorld(terrain: TerrainData, data: NationData, game: GameWorld): Record<string, string[]> {
  return Object.fromEntries(Object.entries(RULES).map(([rule, find]) => {
    const problems = [...find(terrain, data, game)];
    return [rule, problems.length > 5 ? [...problems.slice(0, 5), `and ${problems.length - 5} more`] : problems];
  }));
}

/** Opens a finished world and builds its game map, as the game does. */
export async function buildFrom(blob: Blob, name: string): Promise<{ terrain: TerrainData; data: NationData; game: GameWorld }> {
  const file = await TwcFile.open(new BlobSource(blob, name));
  const terrain = await loadTerrain(file);
  const data = await loadNations(file);
  if (!data) throw new Error(`${name} has no nations yet.`);
  return { terrain, data, game: buildGameWorld(terrain, data) };
}

if (import.meta.main) {
  const path = process.argv[2] ?? 'Forma2.twc';
  const { terrain, data, game } = await buildFrom(await openAsBlob(path), basename(path));
  const { land, sea, lakes } = game.provinces;
  console.log(`${terrain.name}: ${game.nations.length} nations, ${game.states.length} states, ${land} provinces, ${sea} sea zones, ${lakes} lakes, ${game.cities.length} cities`);
  for (const [rule, problems] of Object.entries(checkGameWorld(terrain, data, game))) {
    console.log(`${problems.length === 0 ? 'ok  ' : 'FAIL'}  ${rule}`);
    for (const p of problems) console.log(`        ${p}`);
    if (problems.length > 0) process.exitCode = 1;
  }
}
