import { IDEOLOGY_INFO } from '../../content/ideologies.ts';
import { LINK } from '../../mapbuild/links.ts';
import { NONE, type Goal, type Nation, type Sim, type War } from '../world.ts';
import { isAllianceWar, isInner, isSmall, settle } from './aims.ts';
import { wearOut } from './fatigue.ts';
import { factionOf, leaveFaction, opinion, subjectsOf } from './diplomacy.ts';
import { muster } from './economy.ts';
import { endWar, tidy } from './peace.ts';
import { bigNation } from './politics.ts';

export const memberOf = (war: War, nation: number) => war.members.find((m) => m.nation === nation);

/** Takes nations off the list of those who fight in a war. Their dead still count. */
export function strike(war: War, leaving: (nation: number) => boolean): void {
  for (const m of war.members) if (m.deaths > 0 && leaving(m.nation)) (war.gone ??= [0, 0])[m.attacker ? 0 : 1] += m.deaths;
  war.members = war.members.filter((m) => !leaving(m.nation));
}

/** True when two nations are on the same side of a war, even if one of them is beaten. */
export const sameSide = (sim: Sim, a: number, b: number): boolean => sim.state.wars.some((w) => {
  const [x, y] = [memberOf(w, a), memberOf(w, b)];
  return x !== undefined && y !== undefined && x.attacker === y.attacker;
});

function join(sim: Sim, war: War, nation: number, attacker: boolean): boolean {
  const n = sim.nation(nation);
  if (!n.alive || memberOf(war, nation)) return false;
  // Nobody fights against its own friends.
  if (war.members.some((m) => m.attacker !== attacker && sim.isFriend(m.nation, nation))) return false;
  war.members.push({ nation, attacker, score: 0, deaths: 0, beaten: false, since: sim.state.day });
  sim.state.pacts = sim.state.pacts.filter((p) => {
    const other = p.a === nation ? p.b : p.b === nation ? p.a : -1;
    const foe = other >= 0 && memberOf(war, other);
    return !foe || foe.attacker === attacker;
  });
  sim.refresh();
  return true;
}

/** Those who have no choice but to stand by a nation: its overlord and its subjects. */
function bound(sim: Sim, nation: number): number[] {
  const { overlord } = sim.nation(nation);
  return [...(overlord !== NONE ? [overlord] : []), ...subjectsOf(sim, nation).map((n) => n.id)];
}

/** The allies that a nation could still call into a war. Subjects are left out: they go where their overlord goes. */
export function alliesToCall(sim: Sim, war: War, nation: number): number[] {
  return (factionOf(sim, nation)?.members ?? []).filter((id) => {
    const ally = sim.nation(id);
    return id !== nation && ally.alive && !ally.beaten && ally.overlord === NONE && !memberOf(war, id) && !war.asked.includes(id);
  });
}

/** How much less likely each helper that a side of a small border war already has makes the next one, and the most neighbours who step in at its start. */
const [ONE_IS_ENOUGH, SMALL_RALLY] = [0.3, 1];

/** Whether a called ally takes up arms. Few turn down a friend who is attacked; a war of choice is another matter. */
function answers(sim: Sim, war: War, ally: number, caller: number, attacker: boolean): boolean {
  const n = sim.nation(ally);
  const foe = attacker ? war.defender : war.attacker;
  const foes = war.members.filter((m) => m.attacker !== attacker);
  if (sim.pact('truce', ally, foe) || sim.pact('peace', ally, foe) || foes.some((m) => sim.nation(m.nation).faction === n.faction)) return false;
  const close = sim.closeness(ally, foe) > 0;
  // A strip of land is a matter for the neighbours, and one or two of them are enough.
  const small = isSmall(war);
  if (small && sim.closeness(ally, foe) !== 1 && sim.closeness(ally, caller) !== 1) return false;
  const helpers = war.members.filter((m) => m.attacker === attacker && m.nation !== war.attacker && m.nation !== war.defender && sim.nation(m.nation).overlord === NONE).length;
  // Friends rush to defend, but few want to share in an attack.
  const eager = attacker ? 0.25 + 0.3 * IDEOLOGY_INFO[n.ideology].ambition + (close ? 0.15 : -0.1) : 0.75 + (close ? 0.15 : 0);
  const chance = eager - opinion(sim, ally, foe) / 300 + opinion(sim, ally, caller) / 400 - n.exhaustion;
  return sim.rng.chance(Math.max(0, Math.min(0.95, chance)) * (small ? ONE_IS_ENOUGH ** helpers : 1));
}

/** One nation in a war asks an ally to join it. The ally brings its subjects along. */
export function callToArms(sim: Sim, id: number, caller: number, ally: number): boolean {
  const war = sim.state.wars.find((w) => w.id === id);
  const us = war && memberOf(war, caller);
  if (!war || !us || us.beaten || isInner(war) || !alliesToCall(sim, war, caller).includes(ally)) return false;
  war.asked.push(ally);
  if (!answers(sim, war, ally, caller, us.attacker)) {
    // Being left alone when attacked is not forgotten; turning down a war of choice, or over a strip of land, is easier to forgive.
    sim.remember(caller, ally, isSmall(war) ? -2 : us.attacker ? -5 : -20);
    return false;
  }
  if (!join(sim, war, ally, us.attacker)) return false;
  for (const s of bound(sim, ally)) join(sim, war, s, us.attacker);
  const [a, c] = [sim.nation(ally), sim.nation(caller)];
  // Every answered call is worth knowing; a great power taking up arms is news.
  sim.record('war', bigNation(sim, a) ? 2 : 1, `${a.name} answers the call of ${c.name} and joins the ${war.name}.`, [ally, caller], sim.capitalState(c));
  sim.count();
  return true;
}

export function canAttack(sim: Sim, by: number, on: number): boolean {
  const [us, them] = [sim.nation(by), sim.nation(on)];
  if (by === on || !us.alive || !them.alive || sim.atWar(by, on) || sim.isFriend(by, on) || us.beaten || them.beaten) return false;
  return !sim.pact('truce', by, on) && them.overlord !== by;
}

/** What a war is about, when its goal does not say more. */
const AIMS: Partial<Record<Goal['kind'], string>> = {
  claim: 'over land on their border', conquer: 'to conquer its land', puppet: 'to rule over it', topple: 'to bring down its government',
};

/** Every free member of an alliance that can still fight takes up arms, together with its subjects. */
function mobilise(sim: Sim, war: War, faction: number, side: boolean): void {
  for (const id of [...(sim.state.factions.find((f) => f.id === faction)?.members ?? [])]) {
    if (sim.nation(id).beaten || !join(sim, war, id, side)) continue;
    for (const s of bound(sim, id)) join(sim, war, s, side);
  }
}

/** An alliance war is fought between two alliances: everyone in them takes part, and each side wants the other's alliance gone. */
export function allianceWar(sim: Sim, war: War, goal: Goal, side: boolean): boolean {
  const [ours, theirs] = [factionOf(sim, goal.by), factionOf(sim, goal.target)];
  if (!ours || !theirs || ours === theirs || ours.leader !== goal.by || theirs.leader !== goal.target) return false;
  goal.alliance = { id: theirs.id, name: theirs.name };
  war.goals.push({ kind: 'alliance', by: theirs.leader, target: ours.leader, states: [], alliance: { id: ours.id, name: ours.name } });
  mobilise(sim, war, ours.id, side);
  mobilise(sim, war, theirs.id, !side);
  war.great ??= sim.state.day;
  return true;
}

export function declareWar(sim: Sim, by: number, on: number, goal: Goal): boolean {
  const { state } = sim;
  if (!canAttack(sim, by, on)) return false;
  const [us, them] = [sim.nation(by), sim.nation(on)];
  if (us.overlord !== NONE && us.overlord === on) {
    us.overlord = NONE;
    us.autonomy = 0;
  }
  if (us.faction >= 0 && us.faction === them.faction) leaveFaction(sim, by);
  const alliance = goal.kind === 'alliance';
  if (alliance && (factionOf(sim, by)?.leader !== by || factionOf(sim, on)?.leader !== on)) return false;
  const inner = goal.kind === 'civil' || goal.kind === 'free';
  if (sim.pact('peace', by, on)) {
    state.pacts = state.pacts.filter((p) => p !== sim.pact('peace', by, on));
    for (const o of sim.living()) if (o.id !== by) sim.remember(o.id, by, -10);
  }

  // Alliances that already fight each other get one large war instead of many small ones.
  const allied = (a: number, b: number) => a === b || (sim.nation(a).faction >= 0 && sim.nation(a).faction === sim.nation(b).faction);
  const old = inner ? undefined : state.wars.find((w) => !isInner(w) && [true, false].some((side) => w.members.some((m) => m.attacker === side && !m.beaten && allied(m.nation, by))
    && w.members.some((m) => m.attacker !== side && !m.beaten && allied(m.nation, on))));
  const war: War = old ?? {
    id: state.nextId++, name: nameWar(sim, us, them, goal), since: state.day, attacker: by, defender: on, members: [], goals: [], asked: [], moved: state.day,
  };
  if (!old) state.wars.push(war);
  const side = old ? (war.members.find((m) => allied(m.nation, by) && !m.beaten)?.attacker ?? true) : true;
  join(sim, war, by, side);
  join(sim, war, on, !side);
  const wasSmall = isSmall(war);
  war.goals.push(goal);
  // Those who would not come for a strip of land can be asked again now that there is more to it.
  if (wasSmall && !isSmall(war)) war.asked = war.asked.filter((id) => memberOf(war, id));
  us.plot = null;
  if (alliance) allianceWar(sim, war, goal, side);

  const names: string[] = [];
  if (!inner) {
    for (const id of bound(sim, on)) if (join(sim, war, id, !side)) names.push(sim.nation(id).name);
    for (const p of [...state.pacts]) {
      if (p.kind !== 'guarantee' || p.b !== on || p.a === by || sim.nation(p.a).beaten) continue;
      if (join(sim, war, p.a, !side)) names.push(sim.nation(p.a).name);
    }
    // Those who belong to neither alliance keep out of a war between two of them.
    if (!alliance) names.push(...rally(sim, war, by, on, !side));
  }
  const friends = goal.kind === 'free' ? rally(sim, war, on, by, side, REBEL_BACKING) : [];
  // Overlords and subjects come at once. Other allies send supplies until they are called.
  const helpers: string[] = [];
  for (const id of bound(sim, by)) if (join(sim, war, id, side)) helpers.push(sim.nation(id).name);

  const share = (sim.totals.people[by] + sim.totals.people[on]) / Math.max(1, sim.totals.people.reduce((a, b) => a + b, 0));
  if (inner) {
    // The world also watches a large nation tear itself apart.
    const torn = sim.totals.people[on] / Math.max(1, sim.totals.people.reduce((a, b) => a + b, 0));
    if (torn > 0.02) state.tension = Math.min(100, state.tension + 35 * torn);
  }
  if (!inner) {
    state.tension = Math.min(100, state.tension + (alliance ? 8 : 0.6) + 63 * share + 0.17 * war.members.length);
    us.menace += 0.12;
    for (const o of sim.living()) {
      if (o.id === by || o.id === on) continue;
      const near = sim.closeness(o.id, by);
      sim.remember(o.id, by, (near > 0 ? -6 : -2) + 0.05 * Math.max(-60, Math.min(0, opinion(sim, o.id, on))) * -1);
    }
  }
  sim.remember(on, by, -60);
  sim.remember(by, on, -20);
  const list = (all: string[]) => (all.length > 3 ? `${all.slice(0, 2).join(', ')} and ${all.length - 2} others` : all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`);
  const reason = goal.why ?? (goal.kind === 'claim' && sim.closeness(by, on) !== 1 ? 'over land across the sea' : AIMS[goal.kind]);
  const text = goal.kind === 'civil' ? `Civil war in ${them.name}: ${us.name} rises against the government${goal.why ? ` ${goal.why}` : ''}.`
    : goal.kind === 'free' ? `${us.name} rises for its freedom from ${them.name}${goal.why ? ` ${goal.why}` : ''}.${friends.length > 0 ? ` ${list(friends)} ${friends.length > 1 ? 'stand' : 'stands'} by the rebels.` : ''}`
    : alliance ? `${us.name} leads the ${factionOf(sim, by)!.name} to war to break up the ${goal.alliance!.name}, led by ${them.name}${goal.why ? `, ${goal.why}` : ''}. ${war.members.length} nations take up arms.`
    : `${us.name} declares war on ${them.name}${reason ? ` ${reason}` : ''}${helpers.length > 0 ? `, together with ${list(helpers)}` : ''}.${names.length > 0 ? ` ${list(names)} ${names.length > 1 ? 'stand' : 'stands'} by ${them.name}.` : ''}`;
  const big = bigNation(sim, us) || bigNation(sim, them) || war.members.length > 5;
  sim.record(inner ? 'rebellion' : 'war', big ? 2 : 1, text, [by, on], sim.capitalState(them));
  sim.count();
  return true;
}

/** How strong the attacked side has to be, next to the attackers, before nobody else feels the need to step in. */
const BALANCE = 0.5;
/** The same for the friends of a rising: fewer flock to rebels than to a nation that is attacked. */
const REBEL_BACKING = 0.4;
/** How much of the strength of an ally who has not been called yet makes others feel that the attacked are safe. */
const RESERVE = 0.5;
/** The chance that a neighbour with a little to worry about steps in; more worry adds to it. */
const JOIN = 0.3;
/** How much longer than others rebels hold out: they have nowhere to go back to. */
const RESOLVE = 0.3;

/**
 * Neighbours who fear the attacker step in on the side of the attacked, the most worried first, until that side is
 * a match for the attackers.
 */
function rally(sim: Sim, war: War, by: number, on: number, side: boolean, enough = BALANCE): string[] {
  sim.count();
  const might = (attacker: boolean) => war.members.reduce((sum, m) => sum + (m.attacker === attacker ? sim.might(m.nation) : 0), 0);
  // Allies who can still be called count for something.
  const reserve = () => alliesToCall(sim, war, on).reduce((sum, id) => sum + RESERVE * sim.might(id), 0);
  const worried = [...sim.living()].filter((o) => !o.beaten && o.overlord === NONE && !sim.fighting(o.id) && !sim.pact('truce', o.id, by) && !sim.pact('peace', o.id, by)
    && (sim.closeness(o.id, by) > 0 || sim.closeness(o.id, on) > 0))
    .map((o) => ({ o, worry: (opinion(sim, o.id, on) - opinion(sim, o.id, by)) / 100 + sim.nation(by).menace }))
    .filter((w) => w.worry > 0)
    .sort((a, b) => b.worry - a.worry || a.o.id - b.o.id);
  const names: string[] = [];
  for (const { o, worry } of worried) {
    if (names.length >= SMALL_RALLY && isSmall(war)) break;
    if (might(side) + reserve() >= enough * might(!side)) break;
    if (sim.rng.chance(Math.min(0.85, JOIN + worry)) && join(sim, war, o.id, side)) names.push(o.name);
  }
  return names;
}

function nameWar(sim: Sim, us: Nation, them: Nation, goal: Goal): string {
  const base = goal.kind === 'civil' ? `${them.name} Civil War` : goal.kind === 'free' ? `${us.name} War of Independence` : goal.kind === 'alliance' ? `War of the ${factionOf(sim, us.id)?.name} and the ${factionOf(sim, them.id)?.name}` : `${us.name}–${them.name} War`;
  const before = sim.state.log.filter((e) => e.kind === 'peace' && e.text.includes(base)).length;
  return before === 0 ? base : `${['Second', 'Third', 'Fourth', 'Fifth', 'Sixth'][before - 1] ?? 'Latest'} ${base}`;
}

/** The share of its victory points that a nation can lose before it gives up. */
export function endurance(sim: Sim, n: Nation): number {
  const capital = sim.capitalProvince(n);
  const lostCapital = capital !== NONE && sim.state.controller[capital] !== n.id;
  const rebel = sim.state.wars.some((w) => w.goals.some((g) => (g.kind === 'civil' || g.kind === 'free') && g.by === n.id));
  return Math.max(0.35, Math.min(0.92, 0.5 + 0.22 * n.stability + 0.25 * n.warSupport - 0.35 * n.exhaustion - (lostCapital ? 0.08 : 0) + (rebel ? RESOLVE : 0)));
}

/** Once a day: who gives up, who comes back, and whose war is over. */
export function wars(sim: Sim): void {
  const { state, totals } = sim;
  if (state.wars.length === 0) return;
  for (const n of [...sim.living()]) {
    const in_ = sim.warsOf(n.id);
    if (in_.length === 0) continue;
    const share = totals.points[n.id] > 0 ? totals.lost[n.id] / totals.points[n.id] : 0;
    if (n.beaten) continue;
    const noLand = !sim.statesOf[n.id].some((s) => sim.map.states[s].provinces.some((p) => state.controller[p] === n.id));
    if (share > endurance(sim, n) || noLand) surrender(sim, n);
  }
  for (const war of [...state.wars]) {
    if (!state.wars.includes(war)) continue;
    const up = (attacker: boolean) => war.members.some((m) => m.attacker === attacker && !m.beaten);
    if (!up(true)) endWar(sim, war, up(false) ? 'defender' : null, true);
    else if (!up(false)) endWar(sim, war, 'attacker', true);
  }
}

/** The capital of a beaten nation is free again, so it takes up arms at the side of its friends. */
export function comeBack(sim: Sim, n: Nation): void {
  const { state, map } = sim;
  n.beaten = false;
  for (const w of sim.warsOf(n.id)) memberOf(w, n.id)!.beaten = false;
  sim.refresh();
  for (const s of sim.statesOf[n.id]) for (const p of map.states[s].provinces) if (sim.isFriend(n.id, state.controller[p])) sim.setController(p, n.id);
  tidy(sim);
  const where = muster(sim, n);
  if (where !== NONE) for (let i = 0; i < 3; i++) sim.addDivision(n.id, 0, where, 0.8, 0);
  sim.count();
  sim.record('war', 1, `${n.name} is free again and takes up arms.`, [n.id], sim.capitalState(n));
}

/** The occupiers move into undefended land from where they stand. What they cannot reach goes to the victor. */
export function occupy(sim: Sim, land: number[], by: Set<number>, victor: number): void {
  const { state, map } = sim;
  const open = new Set(land);
  while (open.size > 0) {
    const taken: [number, number][] = [];
    for (const p of open) {
      for (let k = map.first[p]; k < map.first[p + 1]; k++) {
        const q = map.neighbor[k];
        if (map.kind[k] > LINK.strait || open.has(q) || !by.has(state.controller[q])) continue;
        taken.push([p, state.controller[q]]);
        break;
      }
    }
    if (taken.length === 0) for (const p of open) taken.push([p, victor]);
    for (const [p, holder] of taken) {
      open.delete(p);
      // Land of someone who is not part of this war goes back to them.
      const owner = state.owner[map.stateOf[p]];
      sim.setController(p, owner !== NONE && !sim.nation(owner).beaten && !sim.atWar(owner, holder) && owner !== state.controller[p] ? owner : holder);
    }
  }
}

/** Everyone who fights against a nation, even if that nation is beaten, with the strongest first. */
export function enemiesOf(sim: Sim, nation: number): number[] {
  const foes = new Map<number, number>();
  for (const w of sim.warsOf(nation)) {
    const us = memberOf(w, nation)!;
    for (const m of w.members) if (m.attacker !== us.attacker && !m.beaten) foes.set(m.nation, (foes.get(m.nation) ?? 0) + m.score);
  }
  return [...foes].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([id]) => id);
}

/** A beaten nation lays down its arms. Its enemies occupy what is left. */
/** The chance that a foreign victor puts down a rising in the country that has just fallen to it. */
const ORDER_RESTORED = 0.6;

export function surrender(sim: Sim, n: Nation): void {
  const { state, map } = sim;
  // A government that falls to someone else does not by that hand its rebels their victory.
  for (const w of sim.warsOf(n.id)) {
    const rising = w.goals.find((g) => g.kind === 'free' && g.target === n.id);
    if (!rising) continue;
    // Only a victor from another war puts the rising down: those who fight beside the rebels want them to win.
    const outsider = enemiesOf(sim, n.id).some((id) => sim.nation(id).rebelOf === NONE && !memberOf(w, id));
    if (outsider && sim.rng.chance(ORDER_RESTORED)) endWar(sim, w, 'defender', false);
  }
  const foes = enemiesOf(sim, n.id);
  for (const d of sim.army(n.id)) sim.removeDivision(d);
  n.training = [];
  n.landing = null;
  const victor = foes.at(0);
  if (victor !== undefined) {
    n.stock.forEach((v, k) => {
      sim.nation(victor).stock[k] += v * 0.25;
      n.stock[k] = v * 0.1;
    });
    const left = [];
    for (let p = 0; p < map.land; p++) if (state.controller[p] === n.id) left.push(p);
    occupy(sim, left, new Set(foes), victor);
  }
  n.beaten = true;
  for (const w of sim.warsOf(n.id)) memberOf(w, n.id)!.beaten = true;
  sim.refresh();
  sim.count();
  sim.record('surrender', bigNation(sim, n) ? 2 : 1, victor === undefined ? `${n.name} surrenders.` : `${n.name} surrenders to ${sim.nation(victor).name}.`, victor === undefined ? [n.id] : [n.id, victor], sim.capitalState(n));
}

/** Years without a change on the map after which a civil war or rising without a shared front dies down. */
const APART_YEARS = 0.25;

/** True when two armies in a war can still get at each other over land. */
export function touching(sim: Sim, war: War): boolean {
  const { map, state } = sim;
  const side = new Int8Array(state.nations.length);
  for (const m of war.members) if (!m.beaten) side[m.nation] = m.attacker ? 1 : -1;
  for (let p = 0; p < map.land; p++) {
    const us = side[state.controller[p]] ?? 0;
    if (us === 0) continue;
    for (let k = map.first[p]; k < map.first[p + 1]; k++) if (map.kind[k] <= LINK.strait && side[state.controller[map.neighbor[k]]] === -us) return true;
  }
  return false;
}

/** Every ten days: wars that lead nowhere end at the table. Between nations, that is when one side has had enough. */
export function talks(sim: Sim): void {
  const { state, totals, rng } = sim;
  for (const war of [...state.wars]) {
    if (!state.wars.includes(war)) continue;
    const side = (attacker: boolean) => {
      const up = war.members.filter((m) => m.attacker === attacker && !m.beaten).map((m) => m.nation);
      const sum = (of: ArrayLike<number>) => up.reduce((a, n) => a + of[n], 0);
      const people = Math.max(1, sum(totals.people));
      const lead = up.includes(attacker ? war.attacker : war.defender) ? (attacker ? war.attacker : war.defender) : (up[0] ?? -1);
      return {
        lead, might: up.reduce((a, n) => a + sim.might(n), 0) + 0.5, lost: sum(totals.lost) / Math.max(1, sum(totals.points)),
        tired: up.reduce((a, n) => a + sim.nation(n).exhaustion * totals.people[n], 0) / people,
      };
    };
    const [a, d] = [side(true), side(false)];
    if (a.lead < 0 || d.lead < 0) continue;
    const years = (state.day - war.since) / state.yearLength;
    const grim = war.goals.some((g) => g.kind === 'civil');
    const rising = war.goals.find((g) => g.kind === 'free');
    // The rebels are beaten, and only those who came to help them fight on.
    const crushed = rising !== undefined && memberOf(war, rising.by)?.beaten === true;
    if (settle(sim, war) || (!grim && !rising && wearOut(sim, war))) continue;
    // A civil war or rising that has gone quiet dies down. Enemies who cannot get at each other do not wait as long.
    const quiet = grim || rising ? (state.day - war.moved) / state.yearLength : 0;
    const sailing = war.members.some((m) => sim.nation(m.nation).landing?.sailing);
    const apart = !sailing && quiet > 3 * APART_YEARS && !touching(sim, war);
    if ((apart || quiet > (grim ? 3 : 0.9)) && rng.chance((apart ? 0.3 : 0.12) + 0.2 * (a.tired + d.tired))) {
      // A rising that goes quiet under a far stronger government dies down, less surely when it is out of reach.
      const fizzled = rising !== undefined && d.might > 1.2 * a.might && (!apart || rng.chance(0.5));
      endWar(sim, war, crushed || fizzled ? 'defender' : null, false);
      continue;
    }
    if (grim) continue;
    const limited = war.goals.every((g) => g.kind === 'border');
    // The side that is clearly losing asks for terms while it still has something to offer. Rebels do not give in to a
    // bigger army alone: it has to take their land first. Nor does a large nation count on its size in a small war.
    const muscle = rising || limited ? 0 : 1;
    const [losing, winning] = d.lost - a.lost + muscle * 0.25 * Math.log(a.might / d.might) > 0 ? [d, a] : [a, d];
    const lead = losing.lost - winning.lost + muscle * 0.2 * Math.log(winning.might / losing.might);
    // A government cannot talk its way out of a rising: it has to put it down.
    if (rising && !crushed && winning === d) continue;
    const modest = war.goals.every((g) => g.kind === 'claim' || g.kind === 'free' || g.kind === 'border' || g.kind === 'liberate');
    // Two alliances at war fight it out.
    const hope = isAllianceWar(war) ? 0 : lead > 0.3 && years > 0.3 ? (modest ? 0.12 : 0.008) + 0.1 * winning.tired : 0;
    if (rng.chance(hope)) endWar(sim, war, winning === a ? 'attacker' : 'defender', false);
  }
}
