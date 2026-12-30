import { DIVISIONS, GROUND, INFANTRY } from '../../content/forces.ts';
import { TRAITS, type Trait } from '../../content/leaders.ts';
import { LINK } from '../../mapbuild/links.ts';
import { TERRAINS } from '../../mapbuild/provinces.ts';
import { type Battle, type Division, type Nation, NONE, type Sim } from '../world.ts';
import { bury, halt, linkBetween, setOut } from './movement.ts';

const TERRAIN = TERRAINS.map((t) => GROUND[t]);
/** What crossing the border does to an attack. */
const CROSSING = { [LINK.land]: 1, [LINK.river]: 0.72, [LINK.strait]: 0.5, [LINK.coast]: 0.42, [LINK.sea]: 1 };

/** Attacks that a defence wards off still hit now and then; the rest hit far more often. */
const [HIT_WARDED, HIT_OPEN] = [0.1, 0.4];
/** Organisation and health that every hit costs. */
const [ORG_PER_HIT, HEALTH_PER_HIT] = [0.24, 0.1];
/** How much harder a dug-in division holds, and any division that defends its own land. */
const [ENTRENCHED, HOME_GROUND] = [0.38, 1.1];
/** How much of its trenches a defending division loses in an hour of battle. Attack after attack leaves it in the open. */
const TRENCH_WEAR = 0.004;
/** What a worn-out army loses: how hard it holds, and how much faster it gives way when attacked. */
const [WEARY_HOLD, WEARY_BREAK] = [0.4, 1.2];
/**
 * How war weary a nation's army is, from 0 to 1. Nations rarely get past a fifth of full exhaustion, so it counts
 * long before that.
 */
export const weariness = (n: Nation): number => Math.max(0, Math.min(1, (n.exhaustion - 0.02) * 6));
/** Below this part of its organisation a division falls back. */
const BREAKING = 0.05;

/** Joins the battle for a province, or starts one. */
export function attack(sim: Sim, d: Division, province: number): void {
  let battle = sim.state.battles.find((b) => b.province === province);
  if (battle && battle.attackers.length > 0) {
    const first = sim.state.divisions.get(battle.attackers[0]);
    // Two nations that are not friends do not attack side by side.
    if (first && !sim.isFriend(first.nation, d.nation)) return halt(sim, d);
  }
  if (!battle) {
    battle = { id: sim.state.nextId++, province, since: sim.now, attackers: [], defenders: [], odds: 0.5, deaths: 0 };
    sim.state.battles.push(battle);
    sim.unitsWithBattle.set(province, battle);
  }
  d.path = [province];
  d.arrives = 0;
  d.battle = battle.id;
  d.retreating = false;
  battle.attackers.push(d.id);
}

/** How strongly a division fights apart from the ground: men, supply, weapons and leaders. */
function vigor(sim: Sim, d: Division): number {
  const leader = sim.nation(d.nation).leader;
  let skill = 1 + 0.25 * d.skill;
  for (const t of leader.traits) skill += (TRAITS[t] as Trait).attack ?? 0;
  return d.strength * (0.35 + 0.65 * d.supply) * sim.quality(d.nation) * skill;
}

/** Who stands in the two lines of a battle, and how hard each of them fights. The rest wait behind. */
function lines(sim: Sim, attackers: Division[], province: number, defenders: Division[]) {
  const { map } = sim;
  const ground = TERRAIN[map.terrain[province]];
  const directions = new Set(attackers.map((a) => a.province)).size;
  const room = ground.width * (1 + 0.5 * (directions - 1));
  const front = (list: Division[]) => {
    let width = 0;
    return list.filter((d) => (width += DIVISIONS[d.kind].width) <= room || width === DIVISIONS[d.kind].width);
  };
  const [ours, theirs] = [front(attackers), front(defenders)];
  const push = ours.map((d) => {
    const link = linkBetween(sim, d.province, province);
    return vigor(sim, d) * ground.attack * (CROSSING[(link < 0 ? LINK.land : map.kind[link]) as 0] ?? 1);
  });
  const owner = sim.state.owner[map.stateOf[province]];
  const hold = theirs.map((d) => vigor(sim, d) * (1 + ENTRENCHED * d.dug) * (d.nation === owner ? HOME_GROUND : 1) * (1 - WEARY_HOLD * weariness(sim.nation(d.nation))));
  return { ours, theirs, push, hold };
}

/** What a side can expect to lose in an hour. Every division that fires picks one target. */
function expected(from: Division[], power: number[], to: Division[], shield: number[], ward: 'defense' | 'breakthrough'): number {
  let [hardness, guard] = [0, 0];
  to.forEach((d, t) => {
    hardness += DIVISIONS[d.kind].hardness / to.length;
    guard += ((DIVISIONS[d.kind][ward] / 10) * shield[t]) / to.length;
  });
  let fire = 0;
  from.forEach((d, i) => (fire += ((DIVISIONS[d.kind].soft * (1 - hardness) + DIVISIONS[d.kind].hard * hardness) / 10) * power[i]));
  const hit = Math.min(from.length, to.length);
  const each = fire / hit;
  const warded = Math.min(each, guard);
  return hit * (warded * HIT_WARDED + (each - warded) * HIT_OPEN);
}

/**
 * How an attack would go: the time the attackers can keep it up, over the time the defenders can hold. Above 1 the
 * attackers should win. It follows the same sums as the fighting itself.
 */
export function forecast(sim: Sim, attackers: Division[], province: number, defenders: Division[]): number {
  if (defenders.length === 0) return Infinity;
  if (attackers.length === 0) return 0;
  const { ours, theirs, push, hold } = lines(sim, attackers, province, defenders);
  const stamina = (list: Division[]) => list.reduce((sum, d) => sum + Math.max(0, d.org - BREAKING * DIVISIONS[d.kind].org), 0);
  const giveWay = 1 + WEARY_BREAK * weariness(sim.nation(defenders[0].nation));
  const defendersLast = stamina(defenders) / Math.max(1e-9, giveWay * expected(ours, push, theirs, hold, 'defense'));
  const attackersLast = stamina(attackers) / Math.max(1e-9, expected(theirs, hold, ours, push, 'breakthrough'));
  return attackersLast / Math.max(1e-9, defendersLast);
}

/** One hour of every battle. */
export function battles(sim: Sim): void {
  const { state } = sim;
  if (state.battles.length === 0) return;
  for (const battle of [...state.battles]) fight(sim, battle);
  state.battles = state.battles.filter((b) => {
    if (b.attackers.length > 0) return true;
    sim.unitsWithBattle.delete(b.province);
    return false;
  });
}

function fight(sim: Sim, battle: Battle): void {
  const { state, rng } = sim;
  const { province } = battle;
  const attackers: Division[] = [];
  for (const id of battle.attackers) {
    const d = state.divisions.get(id);
    if (d && d.battle === battle.id && d.path[0] === province) attackers.push(d);
  }
  const defenders = sim.units[province].filter((u) => !u.retreating && attackers.some((a) => sim.atWar(a.nation, u.nation)));
  if (defenders.length === 0 || attackers.length === 0) return finish(sim, battle, attackers, defenders);
  battle.defenders = defenders.map((d) => d.id);
  // Whoever has to defend its own place cannot attack at the same time.
  for (const d of defenders) if (d.battle >= 0 && d.battle !== battle.id) halt(sim, d);

  const { ours, theirs, push, hold } = lines(sim, attackers, province, defenders);

  const strike = (from: Division[], power: number[], to: Division[], shield: number[], ward: 'defense' | 'breakthrough') => {
    // Only those who have to hold their ground give way sooner when their nation is worn out.
    const defending = ward === 'defense';
    const received = new Float64Array(to.length);
    from.forEach((d, i) => {
      const t = rng.int(to.length);
      const [a, b] = [DIVISIONS[d.kind], DIVISIONS[to[t].kind]];
      received[t] += ((a.soft * (1 - b.hardness) + a.hard * b.hardness) / 10) * power[i];
    });
    to.forEach((d, t) => {
      if (received[t] === 0) return;
      const kind = DIVISIONS[d.kind];
      const warded = Math.min(received[t], (kind[ward] / 10) * shield[t]);
      const hits = (warded * HIT_WARDED + (received[t] - warded) * HIT_OPEN) * rng.range(0.6, 1.4);
      d.org -= hits * ORG_PER_HIT * (defending ? 1 + WEARY_BREAK * weariness(sim.nation(d.nation)) : 1);
      const loss = Math.min(d.strength, (hits * HEALTH_PER_HIT) / kind.health);
      d.strength -= loss;
      d.skill = Math.min(1, d.skill + 0.0002);
      battle.deaths += loss * kind.men;
      bury(sim, d.nation, loss * kind.men);
      credit(sim, from, d.nation, loss * kind.worth);
    });
  };
  strike(ours, push, theirs, hold, 'defense');
  strike(theirs, hold, ours, push, 'breakthrough');
  for (const d of theirs) {
    d.dug = Math.max(0, d.dug - TRENCH_WEAR);
    d.hit = state.day;
  }

  const ratio = forecast(sim, attackers, province, defenders);
  battle.odds = ratio / (1 + ratio);

  for (const d of ours) if (d.org <= BREAKING * DIVISIONS[d.kind].org || d.strength < 0.12) breakOff(sim, d);
  for (const d of theirs) if (d.org <= BREAKING * DIVISIONS[d.kind].org || d.strength < 0.12) retreat(sim, d);
}

/** The attackers earn score in the war for what the enemy loses. */
function credit(sim: Sim, by: Division[], victim: number, worth: number): void {
  for (const war of sim.state.wars) {
    const them = war.members.find((m) => m.nation === victim);
    if (!them) continue;
    for (const d of by) {
      const us = war.members.find((m) => m.nation === d.nation);
      if (us && us.attacker !== them.attacker) us.score += (worth * 2) / by.length;
    }
  }
}

function breakOff(sim: Sim, d: Division): void {
  d.org = Math.max(0, d.org);
  halt(sim, d);
  if (d.strength < 0.12 || d.province >= sim.map.land) sim.removeDivision(d);
}

/** Falls back to the safest friendly province next to it. With nowhere to go, the division is lost. */
export function retreat(sim: Sim, d: Division): void {
  const { map, state } = sim;
  d.org = Math.max(0, d.org);
  sim.leaveBattle(d);
  let best: number = NONE;
  let bestScore = -Infinity;
  if (d.strength >= 0.12) {
    for (let n = map.first[d.province]; n < map.first[d.province + 1]; n++) {
      const q = map.neighbor[n];
      if (map.kind[n] > LINK.strait || !sim.isFriend(d.nation, state.controller[q])) continue;
      let score = 0;
      for (let m = map.first[q]; m < map.first[q + 1]; m++) {
        const r = map.neighbor[m];
        if (map.kind[m] > LINK.strait) continue;
        if (sim.isFriend(d.nation, state.controller[r])) score += 1;
        else if (sim.atWar(d.nation, state.controller[r])) score -= 1.5;
      }
      if (sim.units[q].length > 0) score += 1;
      if (score > bestScore) [best, bestScore] = [q, score];
    }
  }
  if (best === NONE) {
    bury(sim, d.nation, d.strength * DIVISIONS[d.kind].men * 0.5);
    sim.removeDivision(d);
    return;
  }
  d.path = [best];
  d.retreating = true;
  d.support = false;
  setOut(sim, d);
}

function finish(sim: Sim, battle: Battle, attackers: Division[], defenders: Division[]): void {
  const { state, map } = sim;
  battle.attackers = [];
  battle.defenders = [];
  for (const d of attackers) d.battle = -1;
  for (const d of defenders) d.battle = -1;
  if (battle.deaths > 15_000) {
    const s = map.stateOf[battle.province];
    const city = sim.world.states[s].cities.find((c) => map.cityProvince[c] === battle.province);
    const place = city === undefined ? sim.world.states[s].name : sim.world.cities[city].name;
    const [a, b] = [attackers[0]?.nation, defenders[0]?.nation ?? state.controller[battle.province]];
    const who = a === undefined ? `${sim.nation(b).name} holds its ground` : `${sim.nation(a).name} breaks through`;
    sim.record('battle', battle.deaths > 60_000 ? 1 : 0, `Battle of ${place}: ${who}. ${Math.round(battle.deaths / 1000)},000 people fell.`, a === undefined ? [b] : [a, b], s);
  }
  // Those who won march in. Those who only lent their support stay where they are.
  for (const d of attackers) {
    if (d.support) halt(sim, d);
    else if (d.path.length > 0) setOut(sim, d);
  }
}

export const TYPICAL_ORG = DIVISIONS[INFANTRY].org;
