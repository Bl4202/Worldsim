import type { Economy } from '../mapbuild/economy.ts';
import type { GameWorld, NationInfo } from '../mapbuild/gameWorld.ts';
import { NONE } from '../mapbuild/grid.ts';
import type { Command } from '../sim/commands.ts';
import type { Report } from '../sim/report.ts';
import type { FromSimulation, ToSimulation } from '../workers/simulation.worker.ts';
import { getApp, setApp, setPlaying } from './store.ts';
import { nationFacts } from './worldFacts.ts';

/** Milliseconds between two updates of the panels while time runs. */
const REPORT_MS = 380;
/** The simulation works a little ahead of the clock, so the clock never has to wait: this part of a second. */
const AHEAD = 0.07;

let worker: Worker | null = null;
/** True while the worker has a request that it has not answered. */
let busy = false;
let reported = 0;
let reportWanted = false;
/** The time that the simulation has reached, in days. */
let reached = 0;
/** Peace conferences that have already stopped the game once. */
const opened = new Set<number>();

const send = (message: ToSimulation) => worker?.postMessage(message);

/** Starts the simulation of a world that has nations. */
export function startSimulation(game: GameWorld, economy: Economy, options: { year: number; yearLength: number; dayHours: number; hour: number; radiusKm: number; seed: string }): void {
  stopSimulation();
  const { radiusKm, ...rest } = options;
  worker = new Worker(new URL('../workers/simulation.worker.ts', import.meta.url), { type: 'module' });
  const own = worker;
  const fail = (message: string) => {
    if (worker !== own) return;
    console.error(message);
    stopSimulation();
    setApp({ playing: false, simulationError: 'The simulation has stopped because of a fault. Load the world again to go on.' });
  };
  worker.onerror = (e) => fail(e.message || 'The simulation could not start.');
  worker.onmessage = ({ data }: MessageEvent<FromSimulation>) => {
    if (worker !== own) return;
    if (data.type === 'error') return fail(data.message);
    busy = false;
    const { frame, report } = data;
    reached = frame.day + frame.hour / Math.max(1, Math.round(options.dayHours));
    if (report) apply(report);
    // When time stops, the clock shows the moment that the simulation has reached.
    setApp((s) => ({ frame, controller: frame.controller ?? s.controller, day: s.playing ? s.day : Math.max(s.day, reached) }));
    if (reportWanted && !getApp().playing) ask(reached, true);
  };
  busy = true;
  opened.clear();
  send({ type: 'start', game, economy, options: rest, radiusKm });
  order({ type: 'watchPeace', watch: getApp().watchPeace });
}

export function stopSimulation(): void {
  worker?.terminate();
  worker = null;
  busy = false;
  reportWanted = false;
}

export const order = (command: Command): void => send({ type: 'command', command });

/** Carries out a command at once, even while time stands still, and brings the panels up to date. */
export function orderNow(command: Command): void {
  if (!worker) return;
  busy = true;
  send({ type: 'command', command, now: true, watched: getApp().selection.nation });
}

function ask(day: number, report: boolean): void {
  const { calendar, selection } = getApp();
  if (busy || !worker || !calendar) {
    reportWanted ||= report;
    return;
  }
  busy = true;
  if (report) {
    reported = performance.now();
    reportWanted = false;
  }
  send({ type: 'run', until: Math.floor(day * Math.max(1, Math.round(calendar.dayHours)) + 1e-6), report, watched: selection.nation });
}

/** Brings the panels up to date, for example when another nation is chosen while time stands still. */
export const refreshReport = (): void => ask(reached, true);

/** Moves the clock on by some real time. It never runs ahead of the simulation. */
export function runClock(ms: number): void {
  const { day, speed, calendar } = getApp();
  if (!calendar) return;
  const perSecond = speed / calendar.dayHours;
  const next = day + (ms / 1000) * perSecond;
  if (!worker) {
    if (!getApp().game) setApp({ day: next });
    return;
  }
  setApp({ day: Math.max(day, Math.min(next, reached)) });
  ask(Math.max(reached, next + Math.max(2 / calendar.dayHours, perSecond * AHEAD)), performance.now() - reported > REPORT_MS);
}

// ---- the world as it is now --------------------------------------------------------------------------

function apply(report: Report): void {
  const { game: before, economy, history, pastWars } = getApp();
  if (!before || !economy) return;
  const game = updateGame(before, report);
  const next: Economy = {
    ...economy, population: report.population, civilian: report.civilian, military: report.military, dockyards: report.dockyards,
    infrastructure: report.infrastructure, slots: report.slots, resources: report.resources,
    cityPopulation: economy.cityPopulation.map((p, c) => (p * report.population[game.cities[c].state]) / Math.max(1, economy.population[game.cities[c].state])),
  };
  const { log, labels: _, opinions, ended, ...live } = report;
  // A state on the page may have a new owner.
  const { selection, panel } = getApp();
  const owner = game.states[selection.state]?.nation ?? NONE;
  if (panel === 'state' && owner !== NONE && owner !== selection.nation) setApp({ selection: { ...selection, nation: owner } });
  setApp({ game, economy: next, facts: nationFacts(game, next), live, opinions, history: log.length > 0 ? [...history, ...log] : history, pastWars: ended.length > 0 ? [...pastWars, ...ended] : pastWars });
  // A peace conference that the player wants to watch stops the game.
  const fresh = live.conferences.find((c) => c.watched && !opened.has(c.war.id));
  if (fresh) {
    opened.add(fresh.war.id);
    const { playing, peace } = getApp();
    if (!peace) setApp({ peace: { war: fresh.war.id, resume: playing }, war: null });
    setPlaying(false);
  }
}

/** Copies only what has changed, so that nothing is drawn again without a reason. */
function updateGame(game: GameWorld, { nations, owner, labels }: Report): GameWorld {
  const moved = game.states.some((s, i) => s.nation !== owner[i]);
  const placed = new Map(labels.map((l) => [l.nation, l.label]));
  const renamed = nations.some((n, i) => {
    const old = game.nations[i];
    return !old || old.name !== n.name || old.government !== n.government || old.capital !== n.capital || (old.seat ?? -1) !== n.seat;
  });
  if (!moved && !renamed && placed.size === 0) return game;
  const states = moved ? game.states.map((s, i) => (s.nation === owner[i] ? s : { ...s, nation: owner[i] })) : game.states;
  const cities = moved ? game.cities.map((c) => (c.nation === owner[c.state] ? c : { ...c, nation: owner[c.state] })) : game.cities;
  const own: number[][] = nations.map(() => []);
  owner.forEach((n, s) => n !== NONE && own[n].push(s));
  return {
    ...game, states, cities,
    nations: nations.map((n, i): NationInfo => {
      const old = game.nations[i];
      const list = own[i];
      const label = placed.get(i) ?? old?.label ?? states[list[0] ?? 0].label;
      if (old && old.label === label && old.name === n.name && old.government === n.government && old.capital === n.capital && (old.seat ?? -1) === n.seat && old.states.length === list.length && old.states.every((s, k) => s === list[k])) return old;
      const areaKm2 = list.reduce((sum, s) => sum + states[s].areaKm2, 0);
      return {
        name: n.name, government: n.government, color: n.color, capital: n.capital, seat: n.seat, states: list, areaKm2, label,
        wealth: old?.wealth ?? list.reduce((sum, s) => sum + states[s].wealth * states[s].areaKm2, 0) / Math.max(1, areaKm2),
      };
    }),
  };
}
