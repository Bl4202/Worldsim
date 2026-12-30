import { DIVISIONS } from '../content/forces.ts';
import type { TraitId } from '../content/leaders.ts';
import { People } from '../gen/people.ts';
import type { Economy } from '../mapbuild/economy.ts';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import { NONE } from '../mapbuild/grid.ts';
import type { Rgb } from '../mapbuild/nationColors.ts';
import { Rng } from '../shared/rng.ts';
import type { Command } from './commands.ts';
import { buildSimMap, type SimMap } from './map.ts';
import { Paths } from './paths.ts';

export { NONE };

export interface Leader {
  name: string;
  woman: boolean;
  /** Days since year 0. */
  born: number;
  since: number;
  traits: TraitId[];
}

export type Building = 'civilian' | 'military' | 'dockyards' | 'infrastructure';
export interface Project {
  kind: Building;
  state: number;
  /** Factory work left. */
  left: number;
}

export interface Training {
  /** Position in DIVISIONS. */
  kind: number;
  days: number;
}

/** What a nation fights for. */
/**
 * Claims are for land of its own people, borders for a small piece of a neighbour's land in a short war, liberation for
 * peoples under foreign rule, and humbling for a rival that has grown too dangerous. Alliance wars are led by the leader
 * of one alliance to break up another.
 */
export type GoalKind = 'claim' | 'border' | 'conquer' | 'liberate' | 'humble' | 'puppet' | 'topple' | 'free' | 'civil' | 'alliance';
export interface Goal {
  kind: GoalKind;
  by: number;
  target: number;
  /** The states it is about: what it wants for itself, or wants to see free. */
  states: number[];
  /** Why now, in words that follow the goal. */
  why?: string;
  /** The alliance that it wants to break up. */
  alliance?: { id: number; name: string };
}

export interface Nation {
  id: number;
  name: string;
  government: string;
  color: Rgb;
  alive: boolean;
  founded: number;
  /** Position in the list of cities, or -1. */
  capital: number;
  /** The capital it would choose: it moves back there when the city is its own again. */
  homeCapital: number;
  /** The city it is run from while an enemy holds the capital, or -1. */
  seat: number;
  /** Position in IDEOLOGIES, and the followers of each camp, which add up to 1. */
  ideology: number;
  support: number[];
  leader: Leader;
  /** Day of the next election, or 0 where nobody votes. */
  election: number;
  stability: number;
  warSupport: number;
  /** Political power, to be spent on laws and diplomacy. */
  power: number;
  conscription: number;
  economy: number;
  /** People who fell in battle and are missed in the next call-up. */
  fallen: number;
  /** Everyone who fell since the game began. */
  deaths: number;
  /** Equipment in store and the share of the arms factories that makes each kind, in the order of EQUIPMENT. */
  stock: number[];
  lines: number[];
  training: Training[];
  projects: Project[];
  /** The year whose technology it has mastered. */
  tech: number;
  fleet: number;
  overlord: number;
  /** For subjects: how close they are to freedom, from 0 to 1. */
  autonomy: number;
  /** Id of its alliance, or -1. */
  faction: number;
  /** True while it is beaten and waits for peace. */
  beaten: boolean;
  /** How tired of war its people are, from 0 to 1. */
  exhaustion: number;
  /** How dangerous its conquests make it look, from 0 up. */
  menace: number;
  /** From 0 to 1: how shaken the nation still is by a war that it lost. It fades with the years. */
  defeat: number;
  /** The day until which hard times last, or 0 when times are normal. */
  slump: number;
  plot: { goal: Goal; until: number } | null;
  /** States of each war goal are kept there; this is a landing in the making. */
  landing: { from: number; to: number; units: number[]; since: number; sailing: boolean } | null;
  /** For a side in a civil war: the nation it wants to rule. */
  rebelOf: number;
}

export interface Division {
  id: number;
  nation: number;
  kind: number;
  province: number;
  /** The rest of its way. It is on the road to path[0]. */
  path: number[];
  /** Hours since the start of year 0: when it set out for path[0] and when it gets there; 0 while it waits. */
  left: number;
  arrives: number;
  org: number;
  /** Men and equipment it still has, from 0 to 1. */
  strength: number;
  /** How well it has dug in, from 0 to 1. */
  dug: number;
  /** The day it was last attacked. */
  hit: number;
  skill: number;
  /** How well it is supplied, from 0 to 1. */
  supply: number;
  /** Id of the battle it is in, or -1. */
  battle: number;
  retreating: boolean;
  /** True when it joins an attack but will not move in. */
  support: boolean;
  /** For volunteers: the nation that lent this division and gets it back. */
  from?: number;
}

export interface Battle {
  id: number;
  province: number;
  since: number;
  /** Ids of divisions, in the order they came. The defenders are everyone else in the province. */
  attackers: number[];
  defenders: number[];
  /** Chance that the attackers win, as it looks now, from 0 to 1. */
  odds: number;
  deaths: number;
}

export interface Member {
  nation: number;
  attacker: boolean;
  /** What it did for its side: enemies killed and cities taken. */
  score: number;
  deaths: number;
  beaten: boolean;
  /** Day it joined, when that was after the war began. */
  since?: number;
}

export interface War {
  id: number;
  name: string;
  since: number;
  /** The nations that started it on each side. */
  attacker: number;
  defender: number;
  members: Member[];
  goals: Goal[];
  /** Allies who have been called to arms, whether they came or not. */
  asked: number[];
  /** Day when land last changed hands. */
  moved: number;
  /** The side that has everything it went to war for, since when, and whether its offer of peace was turned down. */
  held?: { attacker: boolean; since: number; refused?: boolean };
  /** The dead of nations that have left the war, on the attackers' side and on the other. */
  gone?: [number, number];
  /** Day when so many had joined that it became a great war. */
  great?: number;
}

export interface Faction {
  id: number;
  name: string;
  leader: number;
  members: number[];
  ideology: number;
  since: number;
  /** Its place in the row of alliance colours: the first that was free when it was founded. */
  color: number;
}

export type PactKind = 'truce' | 'peace' | 'guarantee';
/** A promise between two nations. A guarantee is given by `a` to `b`. */
export interface Pact {
  kind: PactKind;
  a: number;
  b: number;
  until: number;
}

/** What a winner asks for at the peace table. */
export type DemandKind = 'home' | 'goal' | 'land' | 'liberate' | 'subject' | 'topple' | 'humble' | 'fate' | 'reparations' | 'peoples' | 'dissolve';
export interface Demand {
  nation: number;
  kind: DemandKind;
  /** The loser it is asked of, or -1. */
  target: number;
  states: number[];
  /** Peace points that it cost. */
  cost: number;
  text: string;
}

/** A winner at the peace table and the points it has left to spend. */
export interface Seat {
  nation: number;
  points: number;
  start: number;
  /** True when it went to war for something: that costs it half. */
  goal: boolean;
  /** States it took so far. */
  took: number;
  /** True once it wants nothing more. */
  done: boolean;
  /** True once it has asked for reparations, whether it got them or not. */
  asked: boolean;
}

/** A peace conference: the winners take turns, one demand at a time, until nobody wants more. */
export interface Conference {
  war: War;
  winner: 'attacker' | 'defender';
  /** Day it began. */
  day: number;
  seats: Seat[];
  losers: number[];
  /** Losers who surrendered, and those who lost enough to have to give in to anything. */
  crushed: number[];
  broken: number[];
  /** Losers whose fate has been decided. */
  decided: number[];
  /** The states that can change hands, and the winner whose army held each when the fighting stopped, or NONE. */
  free: number[];
  holders: number[];
  /** Positions in war.goals that are still to be met. */
  goals: number[];
  greedy: boolean;
  defending: boolean;
  demands: Demand[];
  /** Position in seats of whoever asks next. */
  next: number;
  /** True when the game stops so that the player can watch it. */
  watched: boolean;
}

/** A war that is over, for the history. */
export interface PastWar {
  id: number;
  name: string;
  since: number;
  ended: number;
  attacker: number;
  defender: number;
  winner: 'attacker' | 'defender' | null;
  members: Member[];
  goals: Goal[];
  gone?: [number, number];
  /** The peace conference, if there was one. */
  seats: Seat[];
  demands: Demand[];
  terms: string[];
}

/** Which peace conferences stop the game so that the player can watch them. */
export type WatchPeace = 'big' | 'all' | 'never';

/** What a beaten nation signed: to pay part of what its factories make, or to keep only a small army. */
export type TreatyKind = 'reparations' | 'disarmed';
export interface Treaty {
  kind: TreatyKind;
  from: number;
  to: number;
  until: number;
  /** The part of its civilian factories that works for the winner. */
  share: number;
}

export type EventKind = 'war' | 'peace' | 'surrender' | 'battle' | 'alliance' | 'politics' | 'rebellion' | 'diplomacy' | 'birth' | 'death';
export interface HistoryEntry {
  id: number;
  day: number;
  kind: EventKind;
  text: string;
  nations: number[];
  /** Where it happened, or -1. */
  state: number;
  /** 0 small, 1 worth knowing, 2 changes the world. */
  weight: number;
}

/** Everything that changes during a game. Plain data, so it can be copied, saved and sent. */
export interface SimState {
  seed: string;
  /** Whole days since the start of year 0, and hours of the running day. */
  day: number;
  hour: number;
  dayHours: number;
  yearLength: number;
  startYear: number;
  random: number[];
  nations: Nation[];
  /** Per state: the nation that owns it, the nation its people feel part of, and how content they are, from 0 to 1. */
  owner: Uint16Array<ArrayBuffer>;
  home: Uint16Array<ArrayBuffer>;
  loyalty: Float32Array<ArrayBuffer>;
  /** Day when the owner last changed. */
  taken: Float64Array<ArrayBuffer>;
  /** Per land province: the nation whose army holds it. */
  controller: Uint16Array<ArrayBuffer>;
  /** Per state. */
  population: Float64Array<ArrayBuffer>;
  startPopulation: Float64Array<ArrayBuffer>;
  civilian: Uint8Array<ArrayBuffer>;
  military: Uint8Array<ArrayBuffer>;
  dockyards: Uint8Array<ArrayBuffer>;
  infrastructure: Uint8Array<ArrayBuffer>;
  slots: Uint8Array<ArrayBuffer>;
  /** What fighting has wrecked, from 0 to 1. */
  damage: Float32Array<ArrayBuffer>;
  resources: Uint16Array<ArrayBuffer>;
  divisions: Map<number, Division>;
  battles: Battle[];
  wars: War[];
  factions: Faction[];
  pacts: Pact[];
  treaties: Treaty[];
  /** What nations remember of each other, from -100 to 100: `size` numbers per nation. */
  memory: Float32Array<ArrayBuffer>;
  size: number;
  tension: number;
  nextId: number;
  log: HistoryEntry[];
  /** Peace conferences that are still going on, and every war that is over. */
  conferences: Conference[];
  pastWars: PastWar[];
  watchPeace: WatchPeace;
}

/** Pieces of connected land, numbered from 1 up: the number of every land province, and the ports of each piece. */
export interface Zones {
  zone: Uint16Array;
  ports: number[][];
}

/** Sums over the states that each nation runs, worked out anew every few days. */
export interface Totals {
  states: Uint16Array;
  people: Float64Array;
  /** People who feel at home in the nation. */
  own: Float64Array;
  civilian: Float32Array;
  military: Float32Array;
  dockyards: Float32Array;
  /** Units of each resource: RESOURCES.length numbers per nation. */
  resources: Float32Array;
  /** Victory points it owns, and those it has lost to an enemy. */
  points: Float32Array;
  lost: Float32Array;
  divisions: Uint16Array;
  /** Fighting worth of its army. */
  army: Float32Array;
  serving: Float64Array;
}

/** A running game: the state, and everything that can be worked out from it. */
export class Sim {
  readonly world: GameWorld;
  readonly map: SimMap;
  readonly state: SimState;
  readonly rng: Rng;
  readonly paths: Paths;
  readonly people: People;
  readonly queue: Command[] = [];

  /** Divisions in every province, lowest id first. */
  readonly units: Division[][];
  /** Ids of divisions by the hour they arrive. */
  readonly arrivals = new Map<number, number[]>();
  readonly statesOf: number[][] = [];
  /** Per pair of nations: at war with each other, and fighting side by side. */
  hostile!: Uint8Array;
  friends!: Uint8Array;
  /** Per pair of nations: 1 when they touch on land, 2 when only a short sail lies between them. */
  near!: Uint8Array;
  totals!: Totals;
  /** Set when owners, controllers or anything about a nation changed, for whoever draws them. */
  ownersChanged = true;
  controllersChanged = true;
  readonly unitsWithBattle = new Map<number, Battle>();
  private nearStale = true;
  private alive: readonly Nation[] = [];
  private readonly zones = new Map<number, Zones>();
  private readonly victoryPoints: ArrayLike<number>;

  constructor(world: GameWorld, economy: Pick<Economy, 'victoryPoints'>, state: SimState) {
    this.world = world;
    this.map = buildSimMap(world, economy.victoryPoints);
    this.state = state;
    this.rng = Rng.restore(state.random);
    this.paths = new Paths(this.map);
    this.people = new People(world);
    this.victoryPoints = economy.victoryPoints;
    this.units = Array.from({ length: this.map.waterEnd }, () => []);
    for (const d of state.divisions.values()) {
      this.units[d.province].push(d);
      if (d.arrives > 0) this.expect(d);
    }
    for (const list of this.units) list.sort((a, b) => a.id - b.id);
    for (const b of state.battles) this.unitsWithBattle.set(b.province, b);
    this.listStates();
    this.refresh();
    this.count();
  }

  /** Hours since the start of year 0. */
  get now(): number {
    return this.state.day * this.state.dayHours + this.state.hour;
  }

  get year(): number {
    return this.state.day / this.state.yearLength;
  }

  nation(id: number): Nation {
    return this.state.nations[id];
  }

  /** Every nation that still has land. The list is made anew whenever one is born or dies. */
  living(): readonly Nation[] {
    return this.alive;
  }

  /** Victory points of a city. */
  points(city: number): number {
    return this.victoryPoints[city];
  }

  atWar(a: number, b: number): boolean {
    return b < this.state.size && this.hostile[a * this.state.size + b] === 1;
  }

  isFriend(a: number, b: number): boolean {
    return b < this.state.size && this.friends[a * this.state.size + b] === 1;
  }

  /** The nations whose land the armies of `a` may cross, as a list of yes and no. */
  open(a: number): Uint8Array {
    return this.friends.subarray(a * this.state.size, (a + 1) * this.state.size);
  }

  /** The pieces of connected land that a nation's armies can use. */
  zonesFor(nation: number): Zones {
    let zones = this.zones.get(nation);
    if (!zones) {
      const { map } = this;
      const zone = this.paths.zones(this.state.controller, this.open(nation));
      const ports: number[][] = [];
      for (let p = 0; p < map.land; p++) if (map.coastal[p] && zone[p] > 0) (ports[zone[p]] ??= []).push(p);
      this.zones.set(nation, (zones = { zone, ports }));
    }
    return zones;
  }

  warsOf(nation: number): War[] {
    return this.state.wars.filter((w) => w.members.some((m) => m.nation === nation));
  }

  fighting(nation: number): boolean {
    return this.state.wars.some((w) => w.members.some((m) => m.nation === nation && !m.beaten));
  }

  closeness(a: number, b: number): number {
    if (this.nearStale) this.measureNear();
    return this.near[a * this.state.size + b];
  }

  neighborsOf(nation: number): number[] {
    if (this.nearStale) this.measureNear();
    const out = [];
    for (const { id } of this.living()) if (id !== nation && this.near[nation * this.state.size + id] > 0) out.push(id);
    return out;
  }

  remember(a: number, b: number, change: number): void {
    const { memory, size } = this.state;
    memory[a * size + b] = Math.max(-100, Math.min(100, memory[a * size + b] + change));
  }

  pact(kind: PactKind, a: number, b: number): Pact | undefined {
    return this.state.pacts.find((p) => p.kind === kind && ((p.a === a && p.b === b) || (kind !== 'guarantee' && p.a === b && p.b === a)));
  }

  treaty(kind: TreatyKind, from: number): Treaty | undefined {
    return this.state.treaties.find((t) => t.kind === kind && t.from === from);
  }

  record(kind: EventKind, weight: number, text: string, nations: number[] = [], state = -1): void {
    this.state.log.push({ id: this.state.nextId++, day: this.state.day, kind, text, nations, state, weight });
  }

  // ---- land ----------------------------------------------------------------------------------------

  setOwner(state: number, nation: number): void {
    const { owner, home, loyalty, taken, day } = this.state;
    const before = owner[state];
    if (before === nation) return;
    if (before !== NONE) this.statesOf[before] = this.statesOf[before].filter((s) => s !== state);
    owner[state] = nation;
    loyalty[state] = home[state] === nation || home[state] === NONE ? 0.85 : 0.2;
    if (home[state] === NONE) home[state] = nation;
    taken[state] = day;
    this.statesOf[nation].push(state);
    this.statesOf[nation].sort((a, b) => a - b);
    this.ownersChanged = true;
    this.nearStale = true;
  }

  setController(province: number, nation: number): void {
    if (this.state.controller[province] === nation) return;
    this.state.controller[province] = nation;
    this.controllersChanged = true;
    this.zones.clear();
  }

  /** Who runs a state: the army that holds its largest city. */
  holder(state: number): number {
    return this.state.controller[this.map.states[state].key];
  }

  capitalState(nation: Nation): number {
    return nation.capital >= 0 ? this.world.cities[nation.capital].state : (this.statesOf[nation.id][0] ?? -1);
  }

  capitalProvince(nation: Nation): number {
    if (nation.capital >= 0) return this.map.cityProvince[nation.capital];
    const first = this.statesOf[nation.id][0];
    return first === undefined ? NONE : this.map.states[first].key;
  }

  /** Where the government sits: the capital, or the city it fled to. */
  seatProvince(nation: Nation): number {
    return nation.seat >= 0 ? this.map.cityProvince[nation.seat] : this.capitalProvince(nation);
  }

  // ---- divisions -----------------------------------------------------------------------------------

  addDivision(nation: number, kind: number, province: number, strength = 1, skill = 0.2): Division {
    const d: Division = {
      id: this.state.nextId++, nation, kind, province, path: [], left: 0, arrives: 0,
      org: DIVISIONS[kind].org * 0.6, strength, dug: 0, hit: 0, skill, supply: 1, battle: -1, retreating: false, support: false,
    };
    this.state.divisions.set(d.id, d);
    this.units[province].push(d);
    return d;
  }

  removeDivision(d: Division): void {
    this.leaveBattle(d);
    this.units[d.province] = this.units[d.province].filter((o) => o !== d);
    this.state.divisions.delete(d.id);
  }

  leaveBattle(d: Division): void {
    if (d.battle < 0) return;
    const battle = this.state.battles.find((b) => b.id === d.battle);
    if (battle) {
      battle.attackers = battle.attackers.filter((id) => id !== d.id);
      battle.defenders = battle.defenders.filter((id) => id !== d.id);
    }
    d.battle = -1;
  }

  place(d: Division, province: number): void {
    if (d.province === province) return;
    this.units[d.province] = this.units[d.province].filter((o) => o !== d);
    d.province = province;
    d.dug = 0;
    const list = this.units[province];
    let i = list.length;
    while (i > 0 && list[i - 1].id > d.id) i--;
    list.splice(i, 0, d);
  }

  expect(d: Division): void {
    const list = this.arrivals.get(d.arrives);
    if (list) list.push(d.id);
    else this.arrivals.set(d.arrives, [d.id]);
  }

  /** The divisions of a nation, lowest id first. */
  army(nation: number): Division[] {
    const out = [];
    for (const d of this.state.divisions.values()) if (d.nation === nation) out.push(d);
    return out;
  }

  // ---- worked out from the state -------------------------------------------------------------------

  private listStates(): void {
    this.statesOf.length = 0;
    for (const _ of this.state.nations) this.statesOf.push([]);
    this.state.owner.forEach((n, s) => n !== NONE && this.statesOf[n].push(s));
  }

  /** Makes room for a nation that has just been added. */
  welcome(nation: Nation): void {
    const { state } = this;
    state.nations.push(nation);
    this.statesOf.push([]);
    if (state.nations.length > state.size) {
      const size = state.size + 48;
      const memory = new Float32Array(size * size);
      for (let a = 0; a < state.size; a++) memory.set(state.memory.subarray(a * state.size, (a + 1) * state.size), a * size);
      state.memory = memory;
      state.size = size;
    }
    this.nearStale = true;
    this.refresh();
    this.count();
  }

  /** Call after any change of wars or alliances. */
  refresh(): void {
    this.zones.clear();
    this.alive = this.state.nations.filter((n) => n.alive);
    const { size, wars, nations } = this.state;
    this.hostile = new Uint8Array(size * size);
    this.friends = new Uint8Array(size * size);
    for (const { id } of nations) this.friends[id * size + id] = 1;
    for (const war of wars) {
      for (const a of war.members) {
        for (const b of war.members) {
          if (a.nation === b.nation || a.beaten || b.beaten) continue;
          (a.attacker === b.attacker ? this.friends : this.hostile)[a.nation * size + b.nation] = 1;
        }
      }
    }
    // Two nations can be on the same side of one war and fight each other in another.
    for (let i = 0; i < this.friends.length; i++) if (this.hostile[i]) this.friends[i] = 0;
  }

  private measureNear(): void {
    const { size, owner } = this.state;
    this.near = new Uint8Array(size * size);
    this.map.states.forEach(({ neighbors, overseas }, s) => {
      const a = owner[s];
      if (a === NONE) return;
      for (const t of neighbors) if (owner[t] !== NONE && owner[t] !== a) this.near[a * size + owner[t]] = 1;
      for (const t of overseas) if (owner[t] !== NONE && owner[t] !== a) this.near[a * size + owner[t]] ||= 2;
    });
    this.nearStale = false;
  }

  /** Adds up what every nation has. */
  count(): void {
    const { state, map } = this;
    const n = state.nations.length;
    const kinds = state.resources.length / Math.max(1, map.states.length);
    const t: Totals = {
      states: new Uint16Array(n), people: new Float64Array(n), own: new Float64Array(n), civilian: new Float32Array(n), military: new Float32Array(n),
      dockyards: new Float32Array(n), resources: new Float32Array(n * kinds), points: new Float32Array(n), lost: new Float32Array(n),
      divisions: new Uint16Array(n), army: new Float32Array(n), serving: new Float64Array(n),
    };
    for (let s = 0; s < map.states.length; s++) {
      const owner = state.owner[s];
      if (owner === NONE) continue;
      const holder = this.holder(s);
      const place = map.states[s];
      t.states[owner]++;
      t.points[owner] += place.points;
      if (holder !== owner && this.atWar(holder, owner)) t.lost[owner] += place.points;
      // Occupied land and unhappy people give less.
      const use = (holder === owner ? 0.5 + 0.5 * state.loyalty[s] : 0.25) * (1 - 0.8 * state.damage[s]);
      t.people[owner] += state.population[s];
      if (holder === owner) t.own[owner] += state.population[s] * (state.home[s] === owner ? 1 : 0.35 * state.loyalty[s]);
      t.civilian[holder] += state.civilian[s] * use;
      t.military[holder] += state.military[s] * use;
      t.dockyards[holder] += state.dockyards[s] * use;
      for (let r = 0; r < kinds; r++) t.resources[holder * kinds + r] += state.resources[s * kinds + r] * use;
    }
    for (const d of state.divisions.values()) {
      const kind = DIVISIONS[d.kind];
      t.divisions[d.nation]++;
      t.army[d.nation] += kind.worth * d.strength;
      t.serving[d.nation] += kind.men * d.strength;
    }
    for (const nation of state.nations) for (const unit of nation.training) t.serving[nation.id] += DIVISIONS[unit.kind].men;
    this.totals = t;
  }

  /** Fighting worth of its army, with better weapons counted in. */
  might(nation: number): number {
    return this.totals.army[nation] * this.quality(nation);
  }

  /** Those who have announced a claim on a nation and are getting ready to attack it. */
  threats(nation: number): number[] {
    const out: number[] = [];
    for (const n of this.state.nations) if (n.alive && n.plot?.goal.target === nation) out.push(n.id);
    return out;
  }

  /** How much better or worse its weapons are than what the time offers. */
  quality(nation: number): number {
    return 1.05 ** (this.state.nations[nation].tech - this.year);
  }
}
