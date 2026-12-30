import type { Economy } from '../mapbuild/economy.ts';
import { type GameWorld, NameFitter } from '../mapbuild/gameWorld.ts';
import { Grid } from '../mapbuild/grid.ts';
import { Clock } from '../sim/clock.ts';
import { type Command, execute } from '../sim/commands.ts';
import { type Frame, frameOf, type Report, reportOf } from '../sim/report.ts';
import { type GameOptions, newGame } from '../sim/start.ts';
import { NONE } from '../sim/world.ts';

export type ToSimulation =
  | { type: 'start'; game: GameWorld; economy: Economy; options: GameOptions; radiusKm: number }
  /** Runs up to an hour, counted from the start of year 0. `report` asks for everything the panels show, too. */
  | { type: 'run'; until: number; report: boolean; watched: number }
  /** With `now`, the command is carried out at once, even while time stands still, and a report comes back. */
  | { type: 'command'; command: Command; now?: boolean; watched?: number };

export type FromSimulation = { type: 'frame'; frame: Frame; report: Report | null } | { type: 'error'; message: string };

/** Time to work before the map gets news, in milliseconds. */
const BUDGET_MS = 28;
/** Names move to their new places a few at a time, so that a great peace does not hold up the war. */
const LABELS_MS = 14;

let clock: Clock | null = null;
let game: GameWorld | null = null;
let fitter: NameFitter | null = null;
let seen = 0;
let seenWars = 0;
/** Peace conferences that the player has been told about. */
const announced = new Set<number>();
/** Who owned every state when names were last placed, and the nations whose names have to move. */
let placed = new Uint16Array(0);
const unplaced = new Set<number>();

function reply(withReport: boolean, watched: number) {
  const { sim } = clock!;
  const frame = frameOf(sim);
  let report: Report | null = null;
  if (withReport) {
    report = reportOf(sim, seen, watched, moveNames(), seenWars);
    seen = sim.state.log.length;
    seenWars = sim.state.pastWars.length;
  }
  const transfer: Transferable[] = [frame.units.buffer, frame.battles.buffer];
  if (frame.controller) transfer.push(frame.controller.buffer);
  self.postMessage({ type: 'frame', frame, report } satisfies FromSimulation, { transfer });
}

function moveNames(): Report['labels'] {
  const { sim } = clock!;
  const { owner, nations } = sim.state;
  if (sim.ownersChanged) {
    sim.ownersChanged = false;
    owner.forEach((n, s) => {
      if (n === placed[s]) return;
      for (const id of [n, placed[s]]) if (id !== NONE) unplaced.add(id);
    });
    placed = owner.slice();
  }
  const out: Report['labels'] = [];
  const started = performance.now();
  for (const id of unplaced) {
    if (out.length > 0 && performance.now() - started > LABELS_MS) break;
    unplaced.delete(id);
    const states = sim.statesOf[id];
    if (states.length === 0) continue;
    const label = fitter!.nation(nations[id].name, states.flatMap((s) => game!.states[s].provinces), states.flatMap((s) => game!.states[s].cities.map((c) => game!.cities[c])));
    out.push({ nation: id, label });
  }
  return out;
}

self.onmessage = ({ data }: MessageEvent<ToSimulation>) => {
  try {
    if (data.type === 'start') {
      game = data.game;
      const sim = newGame(game, data.economy, data.options);
      clock = new Clock(sim, data.economy);
      fitter = new NameFitter(game.cells, game.provinces, new Grid(game.width, game.height, data.radiusKm));
      placed = sim.state.owner.slice();
      sim.ownersChanged = false;
      reply(true, -1);
    } else if (!clock) throw new Error('The simulation has not started.');
    else if (data.type === 'command' && data.now) {
      execute(clock.sim, data.command);
      reply(true, data.watched ?? -1);
    } else if (data.type === 'command') clock.sim.queue.push(data.command);
    else {
      const started = performance.now();
      let news = false;
      while (clock.sim.now < data.until && performance.now() - started < BUDGET_MS && !news) {
        clock.hour();
        // Time stops at once when a peace conference begins that the player wants to watch.
        for (const c of clock.sim.state.conferences) {
          if (!c.watched || announced.has(c.war.id)) continue;
          announced.add(c.war.id);
          news = true;
        }
      }
      reply(data.report || news, data.watched);
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? (error.stack ?? error.message) : String(error) } satisfies FromSimulation);
  }
};
