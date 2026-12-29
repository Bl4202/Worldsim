/** Measures how fast a world runs, in peace and in war: node tools/bench.ts Forma2.twc [years] [seed] */
import { startingEconomy } from '../src/mapbuild/economy.ts';
import { Clock } from '../src/sim/clock.ts';
import { newGame } from '../src/sim/start.ts';
import { loadCached } from './loadCached.ts';

const [path = 'Forma2.twc', years = '10', seed = 'seed 1'] = process.argv.slice(2);
const { game, calendar, dayHours } = await loadCached(path);
const economy = startingEconomy(game, 1936);
const sim = newGame(game, economy, { seed, year: 1936, yearLength: calendar.yearLength, dayHours });
const clock = new Clock(sim, economy);
const { state } = sim;
/** Milliseconds per day, by how many divisions were at war. */
const times: { ms: number; fighting: number }[] = [];
for (let d = 0; d < Number(years) * state.yearLength; d++) {
  const from = performance.now();
  clock.advance((state.day + 1) * state.dayHours);
  const ms = performance.now() - from;
  let fighting = 0;
  if (state.wars.length > 0) for (const x of state.divisions.values()) if (sim.fighting(x.nation)) fighting++;
  times.push({ ms, fighting });
}
const speed = (list: { ms: number }[]) => (list.length === 0 ? 'none' : `${Math.round((1000 * list.length) / list.reduce((a, b) => a + b.ms, 0))} days a second`);
const sorted = [...times].sort((a, b) => a.fighting - b.fighting);
const tenth = Math.ceil(times.length / 10);
console.log(`all: ${speed(times)}; calmest tenth (${sorted[tenth - 1].fighting} divisions at war or fewer): ${speed(sorted.slice(0, tenth))}; busiest tenth (${sorted.at(-tenth)!.fighting} or more): ${speed(sorted.slice(-tenth))}; slowest day ${Math.max(...times.map((t) => t.ms)).toFixed(0)} ms`);
