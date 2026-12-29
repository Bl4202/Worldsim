import { type Economy, RESOURCES } from '../mapbuild/economy.ts';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import { LINK } from '../mapbuild/links.ts';

/** What the lists and panels say about a nation. */
export interface NationFacts {
  people: number;
  areaKm2: number;
  civilian: number;
  military: number;
  dockyards: number;
  factories: number;
  wealth: number;
  /** In the order of RESOURCES. */
  resources: number[];
  landNeighbors: number[];
  /** Nations across a strait or on the shores of the same sea zone, without land neighbours. */
  seaNeighbors: number[];
}

export type RankedFact = 'people' | 'areaKm2' | 'factories' | 'wealth';

/** Who touches whom changes only when borders do. */
const neighbors = new WeakMap<GameWorld, ReturnType<typeof findNeighbors>>();

export function nationFacts(game: GameWorld, economy: Economy): NationFacts[] {
  const near = neighbors.get(game) ?? findNeighbors(game);
  neighbors.set(game, near);
  const sum = (list: number[], of: ArrayLike<number>) => list.reduce((total, s) => total + of[s], 0);
  return game.nations.map((n, i) => {
    const civilian = sum(n.states, economy.civilian);
    const military = sum(n.states, economy.military);
    const dockyards = sum(n.states, economy.dockyards);
    return {
      people: sum(n.states, economy.population),
      areaKm2: n.areaKm2,
      civilian, military, dockyards,
      factories: civilian + military + dockyards,
      wealth: n.wealth,
      resources: RESOURCES.map((_, r) => n.states.reduce((total, s) => total + economy.resources[s * RESOURCES.length + r], 0)),
      landNeighbors: near[i].land,
      seaNeighbors: near[i].sea,
    };
  });
}

/** Place of a nation among all, from 1. */
export const rankOf = (facts: NationFacts[], nation: number, key: RankedFact): number =>
  1 + facts.filter((f) => f[key] > facts[nation][key]).length;

/** Neighbours of every nation, those with the longest shared border first. */
function findNeighbors({ provinces: { links, land, sea, state }, states, nations }: GameWorld): { land: number[]; sea: number[] }[] {
  const borderKm = nations.map(() => new Map<number, number>());
  const overWater = nations.map(() => new Set<number>());
  const nationOf = (p: number) => states[state[p]].nation;
  for (let p = 0; p < land + sea; p++) {
    const shore = new Set<number>();
    for (let n = links.first[p]; n < links.first[p + 1]; n++) {
      const other = links.neighbor[n];
      if (other >= land) continue;
      const b = nationOf(other);
      if (p >= land) shore.add(b);
      else if (b !== nationOf(p)) {
        const border = borderKm[nationOf(p)];
        if (links.kind[n] === LINK.strait) overWater[nationOf(p)]?.add(b);
        else border?.set(b, (border.get(b) ?? 0) + links.km[n]);
      }
    }
    for (const a of shore) for (const b of shore) if (a !== b) overWater[a]?.add(b);
  }
  return nations.map((_, i) => ({
    land: [...borderKm[i]].filter(([n]) => n < nations.length).sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([n]) => n),
    sea: [...overWater[i]].filter((n) => n < nations.length && !borderKm[i].has(n)).sort((a, b) => nations[b].areaKm2 - nations[a].areaKm2),
  }));
}

/** States that touch a state by land or across a strait. */
export function stateNeighbors({ provinces: { links, land, state }, states }: GameWorld, of: number): number[] {
  const near = new Set<number>();
  for (const p of states[of].provinces) {
    for (let n = links.first[p]; n < links.first[p + 1]; n++) if (links.neighbor[n] < land) near.add(state[links.neighbor[n]]);
  }
  near.delete(of);
  return [...near].sort((a, b) => a - b);
}
