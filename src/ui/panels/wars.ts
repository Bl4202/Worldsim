import type { Live } from '../../app/store.ts';
import type { War } from '../../sim/world.ts';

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
      deaths: members.reduce((sum, m) => sum + m.deaths, 0),
    };
  };
  return [side(true), side(false)];
}

export const warsOf = (nation: number, live: Live): War[] => live.wars.filter((w) => w.members.some((m) => m.nation === nation));

const TENSIONS: [number, string][] = [[75, 'The world stands at the edge'], [50, 'Nations arm and choose sides'], [25, 'Neighbours watch each other'], [8, 'Mostly quiet'], [0, 'Peace']];
export const tensionText = (tension: number): string => TENSIONS.find(([from]) => tension >= from)![1];
