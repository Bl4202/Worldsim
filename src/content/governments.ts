import { Rng } from '../shared/rng.ts';

/** Kinds of government that behave alike. The colours stay apart for colour-blind players and from the sea. */
export const FAMILIES = {
  republic: { name: 'Republics', color: '#a394fb' },
  union: { name: 'Federations and confederations', color: '#228435' },
  crown: { name: 'Kingdoms and empires', color: '#c7a125' },
  noble: { name: 'Duchies and principalities', color: '#f199b1' },
  steppe: { name: 'Sultanates and khanates', color: '#843832' },
} as const;
export type Family = keyof typeof FAMILIES;

/** The forms TWC gives its countries. */
const FORMS: Record<string, { family: Family; styles: [string, ...string[]] }> = {
  republic: { family: 'republic', styles: ['Republic of *', '* Republic'] },
  federation: { family: 'union', styles: ['Federation of *', '* Federation'] },
  confederation: { family: 'union', styles: ['* Confederation', 'Confederation of *'] },
  kingdom: { family: 'crown', styles: ['Kingdom of *'] },
  empire: { family: 'crown', styles: ['Empire of *', '* Empire'] },
  duchy: { family: 'noble', styles: ['Duchy of *', 'Grand Duchy of *'] },
  principality: { family: 'noble', styles: ['Principality of *'] },
  sultanate: { family: 'steppe', styles: ['Sultanate of *', '* Sultanate'] },
  khanate: { family: 'steppe', styles: ['* Khanate', 'Khanate of *'] },
  // These two only come about in the game, when a camp takes over by force.
  commune: { family: 'republic', styles: ["People’s Republic of *", '* Workers’ Union'] },
  'national state': { family: 'republic', styles: ['National State of *', '* National Union'] },
};

export const familyOf = (government: string): Family => FORMS[government]?.family ?? 'republic';

/** The full name, such as "Kingdom of Ciaro". Names of several words usually hold their title already. */
export function formalName(name: string, government: string): string {
  const styles = FORMS[government]?.styles;
  if (!styles || /\s/.test(name)) return name;
  return new Rng(name).pick(styles).replace('*', name);
}
