import type { Terrain } from '../mapbuild/provinces.ts';

/** What armies are made of. The order is saved in games. */
export const EQUIPMENT = ['rifles', 'guns', 'trucks', 'tanks'] as const;
export type Equipment = (typeof EQUIPMENT)[number];

/** Names, factory work per piece, and the raw materials a factory needs while it makes them (in the order of RESOURCES). */
export const EQUIPMENT_INFO: Record<Equipment, { name: string; work: number; needs: Partial<Record<string, number>> }> = {
  rifles: { name: 'Small arms', work: 0.5, needs: { steel: 2 } },
  guns: { name: 'Artillery', work: 4, needs: { steel: 2, tungsten: 1 } },
  trucks: { name: 'Vehicles', work: 2.5, needs: { steel: 2, rubber: 1 } },
  tanks: { name: 'Tanks', work: 12, needs: { steel: 3, chromium: 1 } },
};

export interface DivisionKind {
  id: string;
  name: string;
  /** Room it takes in a battle line. */
  width: number;
  /** How long it keeps fighting, and how much it can lose. */
  org: number;
  health: number;
  /** Attacks per hour on people and on armour; what it can ward off when defending and when attacking. */
  soft: number;
  hard: number;
  defense: number;
  breakthrough: number;
  /** Share of armour, from 0 to 1. */
  hardness: number;
  /** km per hour on open ground. */
  speed: number;
  men: number;
  /** Pieces of equipment, in the order of EQUIPMENT. */
  needs: readonly number[];
  trainingDays: number;
  /** Rough worth in a fight, compared to infantry. */
  worth: number;
}

/** Ready-made divisions. The order is saved in games. */
export const DIVISIONS: readonly DivisionKind[] = [
  { id: 'militia', name: 'Militia', width: 14, org: 38, health: 140, soft: 27, hard: 3, defense: 120, breakthrough: 14, hardness: 0, speed: 4, men: 6_000, needs: [550, 0, 0, 0], trainingDays: 25, worth: 0.4 },
  { id: 'infantry', name: 'Infantry', width: 18, org: 58, health: 225, soft: 52, hard: 8, defense: 225, breakthrough: 36, hardness: 0, speed: 4, men: 11_000, needs: [1000, 40, 0, 0], trainingDays: 90, worth: 1 },
  { id: 'motorised', name: 'Motorised infantry', width: 18, org: 56, health: 225, soft: 58, hard: 10, defense: 215, breakthrough: 60, hardness: 0.1, speed: 10, men: 11_000, needs: [900, 40, 380, 0], trainingDays: 110, worth: 1.3 },
  { id: 'armoured', name: 'Armoured', width: 20, org: 44, health: 160, soft: 130, hard: 75, defense: 130, breakthrough: 260, hardness: 0.55, speed: 8, men: 9_000, needs: [350, 30, 240, 180], trainingDays: 140, worth: 2.4 },
];
export const [MILITIA, INFANTRY, MOTORISED, ARMOURED] = [0, 1, 2, 3];

/** What the ground does to a battle: strength left to the attacker, room for divisions, and speed of marching. */
export const GROUND: Record<Terrain, { attack: number; width: number; speed: number }> = {
  plains: { attack: 1, width: 90, speed: 1 },
  forest: { attack: 0.85, width: 76, speed: 0.8 },
  jungle: { attack: 0.7, width: 70, speed: 0.6 },
  marsh: { attack: 0.65, width: 66, speed: 0.55 },
  hills: { attack: 0.78, width: 76, speed: 0.72 },
  mountains: { attack: 0.55, width: 60, speed: 0.5 },
  desert: { attack: 0.95, width: 86, speed: 0.75 },
  tundra: { attack: 0.85, width: 80, speed: 0.65 },
  ice: { attack: 0.6, width: 66, speed: 0.4 },
  urban: { attack: 0.68, width: 86, speed: 0.9 },
  sea: { attack: 1, width: 80, speed: 1 },
  lake: { attack: 1, width: 80, speed: 1 },
};
