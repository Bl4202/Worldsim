import { armies } from '../ai/army.ts';
import { diplomats } from '../ai/diplomacy.ts';
import { ministers } from '../ai/economy.ts';
import { execute } from './commands.ts';
import { capitals } from './systems/capitals.ts';
import { battles } from './systems/combat.ts';
import { conferences } from './systems/conference.ts';
import { fade } from './systems/diplomacy.ts';
import { economy, growth, newYear } from './systems/economy.ts';
import { arrivals, comeAshore } from './systems/movement.ts';
import { politics } from './systems/politics.ts';
import { separatePeaces } from './systems/separate.ts';
import { friends } from './systems/friends.ts';
import { navalWar, Supply, upkeep } from './systems/supply.ts';
import { subjects, unrestMonth } from './systems/unrest.ts';
import { talks, wars } from './systems/war.ts';
import type { Sim } from './world.ts';

const MONTH = 30;

/** Runs a game hour by hour. */
export class Clock {
  readonly sim: Sim;
  readonly supply: Supply;
  private readonly start: { slots: Uint8Array; resources: Uint16Array };

  /** `start` holds the room for factories and the mines on the first day of the game. */
  constructor(sim: Sim, start: { slots: Uint8Array; resources: Uint16Array }) {
    this.sim = sim;
    this.supply = new Supply(sim.map.land);
    this.start = start;
    this.supply.measure(sim, true);
  }

  hour(): void {
    const { sim } = this;
    const { state } = sim;
    this.obey();
    arrivals(sim);
    battles(sim);
    if (++state.hour < state.dayHours) return;
    state.hour = 0;
    state.day++;
    this.day();
  }

  /** Runs whole hours until the given time, counted from the start of year 0. */
  advance(until: number): void {
    while (this.sim.now < until) this.hour();
  }

  private obey(): void {
    const { queue } = this.sim;
    if (queue.length === 0) return;
    // Commands may lead to new ones, which wait for the next hour.
    for (const c of queue.splice(0)) execute(this.sim, c);
  }

  private day(): void {
    const { sim } = this;
    const { state } = sim;
    const { day } = state;
    if (day % 15 === 0 || (day % 3 === 0 && state.wars.length > 0)) this.supply.measure(sim, day % 15 === 0);
    upkeep(sim, this.supply);
    if (state.wars.length > 0) {
      sim.count();
      wars(sim);
      if (day % 10 === 0) {
        talks(sim);
        separatePeaces(sim);
      }
    }
    if (state.conferences.length > 0) conferences(sim);
    if (day % 5 === 0) {
      sim.count();
      economy(sim, 5);
      politics(sim, 5);
      fade(sim, 5);
    }
    if (day % MONTH === 0) {
      growth(sim, MONTH);
      unrestMonth(sim, MONTH);
      subjects(sim, MONTH);
      navalWar(sim);
      friends(sim);
    }
    if (day % state.yearLength === 0) newYear(sim, this.start);
    capitals(sim);
    comeAshore(sim);
    ministers(sim);
    diplomats(sim);
    armies(sim, this.supply);
    state.random = sim.rng.save();
  }
}
