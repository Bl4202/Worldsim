/**
 * Help from friends who are not allies: equipment from those who like a nation at war, and divisions of
 * volunteers from those who like it a lot. Alliances look after their own members.
 */
import type { Division, Sim } from '../world.ts';
import { opinion } from './diplomacy.ts';
import { muster } from './economy.ts';
import { NONE } from '../../mapbuild/grid.ts';

/** How well a nation must think of another to send arms, and to send its own people. */
const [ARMS, MEN] = [30, 40];
/** And how much better than of the other side. */
const PREFERENCE = 40;
/** The part of its stores that a friend sends in a month, when it likes the other a great deal. */
const SHARE = 0.05;
/** Volunteers are at most this part of the sender's army, and this many divisions for one war. */
const [PART, MOST_SENT, MOST_TAKEN] = [0.1, 3, 6];

/** Who has been in the news for helping whom, so that it is said only once. */
const told = new WeakMap<Sim, Set<string>>();

interface Need {
  nation: number;
  /** Those on its side, itself among them, and those it fights. */
  side: number[];
  enemies: number[];
}

/** Every nation at war, with those beside it and against it. */
function needs(sim: Sim): Need[] {
  const out: Need[] = [];
  for (const war of sim.state.wars) {
    const standing = war.members.filter((m) => !m.beaten);
    for (const m of standing) {
      out.push({
        nation: m.nation,
        side: standing.filter((o) => o.attacker === m.attacker).map((o) => o.nation),
        enemies: standing.filter((o) => o.attacker !== m.attacker).map((o) => o.nation),
      });
    }
  }
  return out;
}

/** How much `donor` wants `need` to win, or 0 if it keeps out of it. */
function sympathy(sim: Sim, donor: number, { nation, enemies }: Need): number {
  if (sim.atWar(donor, nation)) return 0;
  const liking = opinion(sim, donor, nation);
  return liking >= ARMS && enemies.every((e) => e !== donor && liking - opinion(sim, donor, e) >= PREFERENCE) ? liking : 0;
}

function announce(sim: Sim, key: string, weight: number, text: string, nations: number[]): void {
  let said = told.get(sim);
  if (!said) told.set(sim, (said = new Set()));
  if (said.has(key)) return;
  said.add(key);
  sim.record('diplomacy', weight, text, nations);
}

function move(sim: Sim, d: Division, to: number, where: number): void {
  sim.leaveBattle(d);
  d.path = [];
  d.arrives = 0;
  d.retreating = false;
  d.nation = to;
  d.org *= 0.6;
  sim.place(d, where);
}

/** Volunteers go home when the war is over, or their own country needs them. */
function recall(sim: Sim): void {
  for (const d of [...sim.state.divisions.values()]) {
    if (d.from === undefined) continue;
    const home = sim.nation(d.from);
    if (home.alive && sim.fighting(d.nation) && !sim.fighting(d.from) && opinion(sim, d.from, d.nation) > 0) continue;
    const where = home.alive ? muster(sim, home) : NONE;
    if (where === NONE) sim.removeDivision(d);
    else move(sim, d, home.id, where);
    delete d.from;
  }
}

/** Once a month. */
export function friends(sim: Sim): void {
  recall(sim);
  const wanted = needs(sim);
  if (wanted.length === 0) return;
  for (const donor of [...sim.living()]) {
    if (donor.beaten || donor.overlord !== NONE || sim.fighting(donor.id)) continue;
    // A friend helps one nation at a time: the one it likes best among those within reach.
    let best: Need | undefined;
    let liking = 0;
    for (const need of wanted) {
      const to = sim.nation(need.nation);
      // A side with an ally on it gets the alliance's help already. Far-off nations only care about their own camp.
      if (to.beaten || (donor.faction >= 0 && need.side.some((id) => sim.nation(id).faction === donor.faction))) continue;
      if (sim.closeness(donor.id, to.id) === 0 && donor.ideology !== to.ideology) continue;
      const much = sympathy(sim, donor.id, need);
      if (much > liking) [best, liking] = [need, much];
    }
    if (!best) continue;
    const to = sim.nation(best.nation);

    const part = SHARE * Math.min(1, liking / 60);
    let sent = 0;
    donor.stock.forEach((stored, k) => {
      donor.stock[k] -= stored * part;
      to.stock[k] += stored * part;
      sent += stored * part;
    });
    if (sent > 1) announce(sim, `arms ${donor.id} ${to.id}`, 0, `${donor.name} sends supplies to ${to.name}.`, [donor.id, to.id]);

    if (liking < MEN) continue;
    const all = [...sim.state.divisions.values()];
    const there = all.filter((d) => d.nation === to.id && d.from !== undefined);
    if (there.some((d) => d.from === donor.id)) continue;
    const army = all.filter((d) => d.nation === donor.id && d.from === undefined && d.battle < 0);
    const count = Math.min(MOST_SENT, MOST_TAKEN - there.length, army.length >= 5 ? Math.ceil(army.length * PART) : 0);
    const where = count > 0 ? muster(sim, to) : NONE;
    if (where === NONE) continue;
    for (const d of army.slice(0, count)) {
      d.from = donor.id;
      move(sim, d, to.id, where);
    }
    announce(sim, `men ${donor.id} ${to.id}`, 1, `Volunteers from ${donor.name} join the fight for ${to.name}.`, [donor.id, to.id]);
  }
}
