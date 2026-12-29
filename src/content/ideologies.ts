/** The four camps of politics. Every nation is ruled by one, and has followers of all. The order is saved in games. */
export const IDEOLOGIES = ['liberal', 'collectivist', 'nationalist', 'traditional'] as const;
export type Ideology = (typeof IDEOLOGIES)[number];
export const [LIBERAL, COLLECTIVIST, NATIONALIST, TRADITIONAL] = [0, 1, 2, 3];

export interface IdeologyInfo {
  /** The people who hold it, and the word for a nation ruled by it. */
  name: string;
  adjective: string;
  /** The four stay apart for colour-blind players, also through the shading of the map. */
  color: string;
  /** How ready its governments are to start wars, from 0 to 1. */
  ambition: number;
  /** Added to the support for war. */
  warSupport: number;
  /** Largest part of a beaten enemy that it takes, from 0 to 1, and whether it likes to rule through puppets. */
  greed: number;
  puppets: boolean;
  /** What a nation becomes when this camp takes over by force. */
  government: string;
}

export const IDEOLOGY_INFO: readonly IdeologyInfo[] = [
  { name: 'Liberals', adjective: 'Liberal', color: '#0e599d', ambition: 0.12, warSupport: -0.05, greed: 0.15, puppets: false, government: 'republic' },
  { name: 'Collectivists', adjective: 'Collectivist', color: '#9e2228', ambition: 0.62, warSupport: 0.08, greed: 0.45, puppets: true, government: 'commune' },
  { name: 'Nationalists', adjective: 'Nationalist', color: '#ae84f2', ambition: 1, warSupport: 0.2, greed: 1, puppets: true, government: 'national state' },
  { name: 'Traditionalists', adjective: 'Traditional', color: '#f2a119', ambition: 0.45, warSupport: 0, greed: 0.4, puppets: true, government: 'kingdom' },
];

/** How two camps feel about each other, from -1 to 1. */
export const SYMPATHY: readonly (readonly number[])[] = [
  [1, -0.7, -0.9, 0],
  [-0.7, 1, -1, -0.5],
  [-0.9, -1, 0.6, -0.1],
  [0, -0.5, -0.1, 0.5],
];
