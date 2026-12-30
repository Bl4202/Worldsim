import type { Live } from '../../app/store.ts';
import { NONE } from '../../mapbuild/grid.ts';
import type { Goal, War } from '../../sim/world.ts';

export interface Side {
  /** Whoever started the war on this side, then its helpers, the strongest first. */
  nations: number[];
  might: number;
  deaths: number;
}

/** The two sides of a war, the attackers first. */
export function sidesOf(war: War, live: Live): [Side, Side] {
  const side = (attacker: boolean): Side => {
    const members = war.members.filter((m) => m.attacker === attacker);
    const leader = attacker ? war.attacker : war.defender;
    return {
      nations: members.map((m) => m.nation).sort((a, b) => Number(b === leader) - Number(a === leader) || live.nations[b].might - live.nations[a].might || a - b),
      might: members.reduce((sum, m) => sum + (m.beaten ? 0 : live.nations[m.nation].might), 0),
      deaths: members.reduce((sum, m) => sum + m.deaths, war.gone?.[attacker ? 0 : 1] ?? 0),
    };
  };
  return [side(true), side(false)];
}

export const warsOf = (nation: number, live: Live): War[] => live.wars.filter((w) => w.members.some((m) => m.nation === nation));

/** How near a member of a war is to giving up, from 0 to 1. Only one that has given up shows 1. */
export function capitulation(nation: number, beaten: boolean, live: Live): number {
  const { lost, holds } = live.nations[nation];
  return beaten ? 1 : Math.min(0.99, lost / holds);
}

/** People of every nation. */
export function peopleOf(live: Live): number[] {
  const people = live.nations.map(() => 0);
  live.owner.forEach((n, s) => n !== NONE && (people[n] += live.population[s]));
  return people;
}

/** The capitulation of a whole side: large nations count for more than small ones. */
export function sideCapitulation(war: War, attacker: boolean, live: Live, people: number[]): number {
  let sum = 0;
  let all = 0;
  for (const m of war.members) {
    if (m.attacker !== attacker) continue;
    const weight = Math.max(1, people[m.nation]);
    sum += weight * capitulation(m.nation, m.beaten, live);
    all += weight;
  }
  return all > 0 ? sum / all : 0;
}

/** Allies who stay out of the war and send supplies to one of its sides. */
export function suppliers(war: War, attacker: boolean, live: Live): number[] {
  if (war.goals.some((g) => g.kind === 'civil' || g.kind === 'free')) return [];
  const busy = new Set(live.wars.flatMap((w) => w.members.filter((m) => !m.beaten).map((m) => m.nation)));
  const side = war.members.filter((m) => m.attacker === attacker && !m.beaten).map((m) => m.nation);
  return live.factions.filter((f) => f.members.some((n) => side.includes(n))).flatMap((f) => f.members.filter((n) => !busy.has(n) && !war.members.some((m) => m.nation === n)));
}

const MOST_NAMED = 4;

/** What a war goal asks for, in words that follow the name of the one who wants it. */
export function goalText(goal: Goal, nation: (id: number) => string, state: (id: number) => string): string {
  const target = nation(goal.target);
  const named = goal.states.slice(0, MOST_NAMED).map(state);
  const rest = goal.states.length - named.length;
  const land = rest > 0 ? `${named.join(', ')} and ${rest} more` : named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}` : (named[0] ?? 'land');
  switch (goal.kind) {
    case 'claim': return `wants to take ${land} from ${target}`;
    case 'border': return `fights a short war for ${land} of ${target}`;
    case 'liberate': return `wants to free the peoples under ${target}`;
    case 'humble': return `wants to break the power of ${target}`;
    case 'conquer': return `wants to conquer ${land} of ${target}`;
    case 'puppet': return `wants to make ${target} its subject`;
    case 'topple': return `wants to replace the government of ${target}`;
    case 'alliance': return `wants to break up the ${goal.alliance?.name ?? `alliance of ${target}`}`;
    case 'free': return `fights to be free from ${target}`;
    case 'civil': return `fights to rule ${target}`;
  }
}

const TENSIONS: [number, string][] = [[75, 'The world stands at the edge'], [50, 'Nations arm and choose sides'], [25, 'Neighbours watch each other'], [8, 'Mostly quiet'], [0, 'Peace']];
export const tensionText = (tension: number): string => TENSIONS.find(([from]) => tension >= from)![1];
