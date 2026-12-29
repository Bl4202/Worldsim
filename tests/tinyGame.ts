import { startingEconomy } from '../src/mapbuild/economy.ts';
import { problems } from '../src/sim/check.ts';
import { Clock } from '../src/sim/clock.ts';
import { newGame } from '../src/sim/start.ts';
import { buildFrom } from '../tools/checkWorld.ts';
import { makeTestWorld } from '../tools/makeTestWorld.ts';

const { terrain, data, game } = await buildFrom(new Blob([await makeTestWorld({ width: 512, seed: 3, nations: 10 })]), 'test.twc');
const { yearLength } = terrain.calendar;
export { data, game, terrain, yearLength };
export const economy = startingEconomy(game, 1936);

/** A new game on the tiny world. */
export function start(seed = 'test'): Clock {
  return new Clock(newGame(game, economy, { seed, year: 1936, yearLength, dayHours: 24 }), economy);
}

/** Runs whole days, and stops early when `until` says so. Returns everything that should never have happened. */
export function run(clock: Clock, days: number, until: () => boolean = () => false): string[] {
  const found = new Set<string>();
  const { state } = clock.sim;
  for (let d = 0; d < days && !until(); d++) {
    clock.advance((state.day + 1) * state.dayHours);
    for (const p of problems(clock.sim)) found.add(`day ${state.day}: ${p}`);
  }
  return [...found].slice(0, 5);
}
