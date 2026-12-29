import { type Family, familyOf } from './governments.ts';
import { COLLECTIVIST, LIBERAL, NATIONALIST } from './ideologies.ts';

/** What kind of person leads a nation. Every number changes something by that much. */
export interface Trait {
  name: string;
  tells: string;
  ambition?: number;
  stability?: number;
  warSupport?: number;
  research?: number;
  building?: number;
  output?: number;
  attack?: number;
  relations?: number;
}

export const TRAITS = {
  warmonger: { name: 'Warmonger', tells: 'Looks for reasons to fight.', ambition: 0.6, relations: -8, warSupport: 0.1 },
  dove: { name: 'Peacemaker', tells: 'Would rather talk than fight.', ambition: -0.6, relations: 8, stability: 0.03 },
  schemer: { name: 'Schemer', tells: 'Always has a plan for the neighbours.', ambition: 0.3, relations: -4 },
  diplomat: { name: 'Diplomat', tells: 'Makes friends easily.', relations: 12 },
  builder: { name: 'Builder', tells: 'Puts up factories faster.', building: 0.15 },
  organiser: { name: 'Organiser', tells: 'Gets more out of the arms industry.', output: 0.1 },
  scholar: { name: 'Friend of science', tells: 'Speeds up research.', research: 0.1 },
  beloved: { name: 'Beloved', tells: 'The people stand behind them.', stability: 0.1 },
  iron: { name: 'Iron fist', tells: 'Keeps order by fear.', stability: 0.05, warSupport: 0.05, relations: -5 },
  veteran: { name: 'Old soldier', tells: 'Knows how to win battles.', attack: 0.05, warSupport: 0.05 },
  idle: { name: 'Idle', tells: 'Leaves the work to others.', building: -0.08, research: -0.05, ambition: -0.25 },
  corrupt: { name: 'Corrupt', tells: 'Friends come first.', stability: -0.06, building: -0.06 },
} as const satisfies Record<string, Trait>;
export type TraitId = keyof typeof TRAITS;
export const TRAIT_IDS = Object.keys(TRAITS) as TraitId[];

type Pair = readonly [her: string, him: string];
const same = (title: string): Pair => [title, title];
const CROWNS: Record<string, Pair> = {
  kingdom: ['Queen', 'King'], empire: ['Empress', 'Emperor'], duchy: ['Duchess', 'Duke'], principality: ['Princess', 'Prince'],
  sultanate: ['Sultana', 'Sultan'], khanate: ['Khatun', 'Khan'],
};
const BY_FAMILY: Record<Family, Pair> = {
  republic: same('President'), union: same('President'), crown: ['Queen', 'King'], noble: ['Duchess', 'Duke'], steppe: ['Khatun', 'Khan'],
};

/** What the leader of a nation is called. */
export function titleOf(government: string, ideology: number, woman: boolean): string {
  const crown = CROWNS[government];
  const pair = ideology === COLLECTIVIST ? same('Chair') : ideology === NATIONALIST ? same('Marshal')
    : ideology === LIBERAL && crown ? same('Prime Minister') : (crown ?? BY_FAMILY[familyOf(government)]);
  return pair[woman ? 0 : 1];
}
