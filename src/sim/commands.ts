import { DIVISIONS } from '../content/forces.ts';
import { CONSCRIPTION, ECONOMY, LAW_COST } from '../content/laws.ts';
import { BUILDING_WORK } from './systems/economy.ts';
import { addGoal } from './systems/aims.ts';
import { agree, dissolveFaction, foundFaction, joinFaction, leaveFaction } from './systems/diplomacy.ts';
import { coup } from './systems/coup.ts';
import { halt, sendTo } from './systems/movement.ts';
import { callToArms, declareWar } from './systems/war.ts';
import { stepConference } from './systems/conference.ts';
import { endWar } from './systems/peace.ts';
import type { Building, Goal, PactKind, Sim, WatchPeace } from './world.ts';

/** Everything anyone can ask of the world. Players, the computer and gods all use these. */
export type Command =
  | { type: 'move'; nation: number; units: number[]; to: number; sea?: boolean; support?: boolean }
  | { type: 'halt'; nation: number; units: number[] }
  | { type: 'disband'; nation: number; units: number[] }
  | { type: 'train'; nation: number; kind: number; days: number }
  | { type: 'build'; nation: number; kind: Building; state: number }
  | { type: 'lines'; nation: number; lines: number[] }
  | { type: 'law'; nation: number; law: 'conscription' | 'economy'; level: number }
  | { type: 'plot'; nation: number; goal: Goal; days: number }
  | { type: 'declareWar'; nation: number; on: number; goal: Goal }
  /** Adds to what a war is about. */
  | { type: 'addGoal'; war: number; goal: Goal }
  | { type: 'makePeace'; war: number; winner: 'attacker' | 'defender' | null }
  | { type: 'pact'; kind: PactKind; a: number; b: number; years: number }
  | { type: 'foundFaction'; nation: number; name: string; partner: number }
  | { type: 'joinFaction'; nation: number; faction: number }
  | { type: 'leaveFaction'; nation: number; why?: string }
  | { type: 'coup'; nation: number; on: number }
  | { type: 'dissolveFaction'; faction: number }
  | { type: 'callToArms'; war: number; nation: number; ally: number }
  /** Moves the peace conference of a war on by one demand, or to its end. */
  | { type: 'conference'; war: number; finish: boolean }
  | { type: 'watchPeace'; watch: WatchPeace };

/** Runs a command if the rules allow it. */
export function execute(sim: Sim, c: Command): boolean {
  const nation = 'nation' in c ? sim.nation(c.nation) : null;
  if ('nation' in c && !nation?.alive) return false;
  switch (c.type) {
    case 'move': {
      let any = false;
      for (const id of c.units) {
        const d = sim.state.divisions.get(id);
        if (d?.nation === c.nation) any = sendTo(sim, d, c.to, c.sea ?? false, c.support) || any;
      }
      return any;
    }
    case 'halt':
    case 'disband': {
      const own = c.units.map((id) => sim.state.divisions.get(id)).filter((d) => d?.nation === c.nation && !d.retreating);
      for (const d of own) {
        halt(sim, d!);
        if (c.type === 'halt') continue;
        // The weapons go into store.
        DIVISIONS[d!.kind].needs.forEach((need, k) => (nation!.stock[k] += need * d!.strength * 0.8));
        sim.removeDivision(d!);
      }
      return own.length > 0;
    }
    case 'train':
      nation!.training.push({ kind: c.kind, days: c.days });
      return true;
    case 'build':
      if (sim.state.owner[c.state] !== c.nation) return false;
      nation!.projects.push({ kind: c.kind, state: c.state, left: BUILDING_WORK[c.kind] });
      return true;
    case 'lines': {
      const total = c.lines.reduce((a, b) => a + Math.max(0, b), 0);
      if (total <= 0) return false;
      nation!.lines = c.lines.map((l) => Math.max(0, l) / total);
      return true;
    }
    case 'law': {
      const laws = c.law === 'conscription' ? CONSCRIPTION : ECONOMY;
      if (!laws[c.level] || nation![c.law] === c.level || nation!.power < LAW_COST) return false;
      nation!.power -= LAW_COST;
      nation![c.law] = c.level;
      return true;
    }
    case 'plot':
      nation!.plot = { goal: c.goal, until: sim.state.day + c.days };
      return true;
    case 'declareWar':
      return declareWar(sim, c.nation, c.on, c.goal);
    case 'addGoal':
      return addGoal(sim, c.war, c.goal);
    case 'makePeace': {
      const war = sim.state.wars.find((w) => w.id === c.war);
      if (war) endWar(sim, war, c.winner, false);
      return war !== undefined;
    }
    case 'pact':
      return agree(sim, c.kind, c.a, c.b, c.years);
    case 'foundFaction':
      return foundFaction(sim, c.nation, c.name, c.partner);
    case 'joinFaction':
      return joinFaction(sim, c.nation, c.faction);
    case 'leaveFaction':
      return leaveFaction(sim, c.nation, false, c.why);
    case 'coup':
      return coup(sim, c.nation, c.on);
    case 'dissolveFaction':
      return dissolveFaction(sim, c.faction);
    case 'callToArms':
      return callToArms(sim, c.war, c.nation, c.ally);
    case 'conference':
      return stepConference(sim, c.war, c.finish);
    case 'watchPeace':
      sim.state.watchPeace = c.watch;
      return true;
  }
}
