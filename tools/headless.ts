/** Lets worlds run by themselves and checks them every day: node tools/headless.ts Forma2.twc [years] [seeds] [first year] [file for the history] */
import { writeFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { startingEconomy } from '../src/mapbuild/economy.ts';
import { problems, fingerprint } from '../src/sim/check.ts';
import { Clock } from '../src/sim/clock.ts';
import { newGame } from '../src/sim/start.ts';
import { loadCached } from './loadCached.ts';

interface Job {
  path: string;
  years: number;
  seed: string;
  year: number;
}

export interface Report {
  seed: string;
  seconds: number;
  print: string;
  problems: string[];
  /** Seconds spent on looking for problems. */
  checking: number;
  lines: string[];
  history: string[];
  events: Record<string, number>;
  moved: number;
  alive: number;
}

async function run({ path, years, seed, year }: Job): Promise<Report> {
  const { game, calendar, dayHours } = await loadCached(path);
  const economy = startingEconomy(game, year);
  const sim = newGame(game, economy, { seed, year, yearLength: calendar.yearLength, dayHours });
  const clock = new Clock(sim, economy);
  const { state } = sim;
  /** Every kind of problem, the first time it was seen, and how often it came. */
  const found = new Map<string, { first: string; times: number }>();
  const lines: string[] = [];
  const before = state.owner.slice();
  let checking = 0;
  const events: Record<string, number> = {};
  const count = (what: string) => (events[what] = (events[what] ?? 0) + 1);
  let seen = 0;
  const started = performance.now();
  for (let y = 0; y < years; y++) {
    const from = performance.now();
    let most = 0;
    for (let d = 0; d < state.yearLength; d++) {
      clock.advance((state.day + 1) * state.dayHours);
      most = Math.max(most, state.wars.length);
      const t = performance.now();
      for (const p of problems(sim)) {
        const kind = p.replace(/\b\d[\d.e+-]*|\b\p{Lu}\S*/gu, '…');
        const old = found.get(kind);
        if (old) old.times++;
        else found.set(kind, { first: `day ${state.day}: ${p}`, times: 1 });
      }
      checking += performance.now() - t;
    }
    for (const e of state.log.slice(seen)) {
      if (e.kind === 'war' && /declares war/.test(e.text)) count('wars');
      if (e.kind === 'peace') count(/victory/.test(e.text) ? 'victories' : 'draws');
      if (e.kind === 'rebellion') count(/^Civil/.test(e.text) ? 'civil wars' : 'risings');
      if (e.kind === 'politics') count(/^Coup/.test(e.text) ? 'coups' : /election/.test(e.text) ? 'changes by vote' : 'new leaders');
      if (e.kind === 'surrender' || e.kind === 'death') count(e.kind);
    }
    seen = state.log.length;
    if (y % 10 === 9 || y === years - 1) {
      const living = [...sim.living()];
      const sum = (l: ArrayLike<number>) => Array.from(l).reduce((a, b) => a + b, 0);
      const top = [...living].sort((a, b) => sim.totals.people[b.id] - sim.totals.people[a.id]).slice(0, 3).map((n) => `${n.name} ${sim.statesOf[n.id].length}`);
      const camps = [0, 1, 2, 3].map((i) => living.filter((n) => n.ideology === i).length).join('/');
      lines.push(`  ${year + y + 1}: ${living.length} nations (${camps}), ${living.filter((n) => n.overlord !== 0xffff).length} subjects, ${state.factions.length} alliances, ${state.wars.length} wars (most ${most}), tension ${state.tension.toFixed(0)}, ${state.divisions.size} divisions, `
        + `${(sum(state.population) / 1e6).toFixed(0)}M people, factories ${sum(state.civilian)}+${sum(state.military)}+${sum(state.dockyards)}, fallen ${(state.nations.reduce((a, n) => a + n.deaths, 0) / 1e6).toFixed(1)}M, stability ${(living.reduce((a, n) => a + n.stability, 0) / living.length).toFixed(2)}, `
        + `year took ${((performance.now() - from) / 1000).toFixed(1)}s; largest: ${top.join(', ')}`);
    }
  }
  const seconds = (performance.now() - started - checking) / 1000;
  return {
    seed, seconds, print: fingerprint(sim), problems: [...found.values()].map((f) => `${f.first} (${f.times} times)`), checking: checking / 1000, lines, events, moved: state.owner.reduce((sum, n, s) => sum + (n !== before[s] ? 1 : 0), 0), alive: sim.living().length,
    history: state.log.map((e) => `${Math.floor(e.day / state.yearLength)}.${String(e.day % state.yearLength).padStart(3, '0')} ${'*'.repeat(e.weight).padEnd(2)} ${e.kind.padEnd(10)} ${e.text}`),
  };
}

if (isMainThread && import.meta.main) {
  const [path = 'Forma2.twc', years = '50', seeds = '4', year = '1936', file] = process.argv.slice(2);
  await loadCached(path);
  // The first seed runs twice: the same seed must give the same world.
  const names = Array.from({ length: Number(seeds) }, (_, i) => `seed ${i + 1}`);
  const jobs = [...names, names[0]].map((seed): Job => ({ path, years: Number(years), seed, year: Number(year) }));
  const reports = await Promise.all(jobs.map((job) => new Promise<Report>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: job });
    worker.once('message', resolve);
    worker.once('error', reject);
  })));
  const again = reports.pop()!;
  for (const r of reports) {
    console.log(`${r.seed}: ${r.seconds.toFixed(1)}s for ${years} years (${Math.round((Number(years) * 365) / r.seconds)} days a second, and ${r.checking.toFixed(0)}s of checks), ${r.moved} states changed hands, ${r.alive} nations at the end; ${Object.entries(r.events).map(([k, v]) => `${v} ${k}`).join(', ')}`);
    for (const l of r.lines) console.log(l);
    for (const p of r.problems) console.log(`  PROBLEM  ${p}`);
    if (r.problems.length > 0) process.exitCode = 1;
  }
  if (file) writeFileSync(file, reports[0].history.join('\n'));
  const same = again.print === reports[0].print;
  console.log(same ? `ok    the same seed gave the same world twice (${again.print})` : `FAIL  the same seed gave two different worlds (${again.print} and ${reports[0].print})`);
  if (!same) process.exitCode = 1;
} else if (!isMainThread) parentPort!.postMessage(await run(workerData as Job));
