import { ARMOURED, DIVISIONS, INFANTRY, MILITIA } from '../content/forces.ts';
import { People } from '../gen/people.ts';
import type { Economy } from '../mapbuild/economy.ts';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import { NONE } from '../mapbuild/grid.ts';
import { Rng } from '../shared/rng.ts';
import { startingSupport } from './systems/politics.ts';
import { type Nation, Sim, type SimState } from './world.ts';
import { moods } from './systems/loyalty.ts';

export interface GameOptions {
  seed: string;
  year: number;
  yearLength: number;
  dayHours: number;
  /** Hour of the first day at which the game begins. */
  hour?: number;
}

/** Room for this many new nations before the tables have to grow. */
const SPARE = 48;

/**
 * The world on the first day of a game. Leaders and politics depend only on the world, so every game on it starts the
 * same; the seed decides what happens next.
 */
export function newGame(world: GameWorld, economy: Economy, options: GameOptions): Sim {
  const { states, nations } = world;
  const { yearLength } = options;
  const day = options.year * yearLength;
  const people = new People(world);
  const size = nations.length + SPARE;

  const list = nations.map((n, id): Nation => {
    const rng = new Rng(`${n.name} at the start`);
    const home = n.states[0] ?? 0;
    const { ideology, support, votes } = startingSupport(rng, n.government);
    return {
      id, name: n.name, government: n.government, color: n.color, alive: n.states.length > 0, founded: 0, capital: n.capital, homeCapital: n.capital, seat: -1, ideology, support,
      leader: { ...people.leader(rng, home, day, yearLength), since: day - rng.int(6 * yearLength) },
      election: votes ? day + 60 + rng.int(4 * yearLength) : 0,
      stability: rng.range(0.42, 0.72), warSupport: rng.range(0.15, 0.45), power: rng.range(20, 100), conscription: 1, economy: 0,
      fallen: 0, deaths: 0, stock: [0, 0, 0, 0], lines: [0.7, 0.3, 0, 0], training: [], projects: [],
      tech: options.year + (n.wealth - 38) * 0.055 + rng.range(-0.6, 0.6), fleet: 0, overlord: NONE, autonomy: 0, faction: -1, beaten: false, exhaustion: 0, menace: 0, defeat: 0, slump: 0,
      plot: null, landing: null, rebelOf: NONE,
    };
  });
  const memory = new Float32Array(size * size);
  const old = new Rng(`${nations[0]?.name} and the others`);
  for (let a = 0; a < nations.length; a++) for (let b = 0; b < a; b++) memory[a * size + b] = memory[b * size + a] = old.gauss() * 9;

  const owner = Uint16Array.from(states, (s) => s.nation);
  const state: SimState = {
    seed: options.seed, day, hour: options.hour ?? 0, dayHours: Math.max(1, Math.round(options.dayHours)), yearLength, startYear: options.year,
    random: new Rng(options.seed).save(), nations: list, owner, home: owner.slice(), loyalty: new Float32Array(states.length).fill(0.85), taken: new Float64Array(states.length).fill(day - 50 * yearLength),
    controller: Uint16Array.from({ length: world.provinces.land }, (_, p) => owner[world.provinces.state[p]]),
    population: economy.population.slice(), startPopulation: economy.population.slice(), civilian: economy.civilian.slice(), military: economy.military.slice(),
    dockyards: economy.dockyards.slice(), infrastructure: economy.infrastructure.slice(), slots: economy.slots.slice(), damage: new Float32Array(states.length),
    resources: economy.resources.slice(), divisions: new Map(), battles: [], wars: [], factions: [], pacts: [], treaties: [], memory, size, tension: 4, nextId: 1, log: [],
    conferences: [], pastWars: [], watchPeace: 'never',
  };
  const sim = new Sim(world, economy, state);
  for (const n of sim.living()) equip(sim, n, new Rng(`${n.name} army`));
  sim.count();
  // Every region starts with its own mood, but none so low that it rises at once.
  moods(sim).goal.forEach((mood, s) => (state.loyalty[s] = Math.max(0.45, mood)));
  sim.state.log.length = 0;
  return sim;
}

/** Gives a nation the army and fleet that its people and industry can keep in peace. */
function equip(sim: Sim, n: Nation, rng: Rng): void {
  const { totals } = sim;
  const wanted = Math.round((totals.people[n.id] * 0.0036) / DIVISIONS[INFANTRY].men * rng.range(0.7, 1.3));
  const count = Math.max(1, Math.min(wanted, 2 + Math.round(totals.military[n.id] * 4)));
  const own = sim.statesOf[n.id].map((s) => sim.map.states[s].key);
  const armour = n.tech >= 1930 ? Math.floor(count / 16) : 0;
  for (let i = 0; i < count; i++) {
    const kind = i < armour ? ARMOURED : totals.military[n.id] < 1 && i > 0 ? MILITIA : INFANTRY;
    const d = sim.addDivision(n.id, kind, own[i % own.length], 1, 0.2);
    d.org = DIVISIONS[kind].org;
  }
  n.stock = [600 + count * 250, count * 8, count * 6, armour * 30];
  n.fleet = totals.dockyards[n.id] * rng.range(8, 16);
}

