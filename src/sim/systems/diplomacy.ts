import { IDEOLOGY_INFO, SYMPATHY } from '../../content/ideologies.ts';
import { type Faction, type Nation, NONE, type PactKind, type Sim, type TreatyKind } from '../world.ts';
import { traitSum } from './economy.ts';

/** What one nation thinks of another, from about -200 to 200, with the reasons. */
export function reasons(sim: Sim, a: number, b: number): { text: string; value: number }[] {
  const { state } = sim;
  const [us, them] = [sim.nation(a), sim.nation(b)];
  const out: { text: string; value: number }[] = [];
  const add = (text: string, value: number) => Math.abs(value) >= 1 && out.push({ text, value: Math.round(value) });
  add(us.ideology === them.ideology ? 'Same camp' : 'Different camps', SYMPATHY[us.ideology][them.ideology] * 28);
  if (us.faction >= 0) add(us.faction === them.faction ? 'Allies' : them.faction >= 0 ? 'Rival alliances' : '', us.faction === them.faction ? 60 : them.faction >= 0 ? -20 : 0);
  if (them.overlord === a || us.overlord === b) add('Overlord and subject', 40);
  if (sim.closeness(a, b) === 1) add('Border quarrels', -12);
  let claims = 0;
  for (const s of sim.statesOf[b]) if (state.home[s] === a) claims++;
  add('Holds our land', -Math.min(70, claims * 22));
  add('Conquests', -Math.min(80, them.menace * 60));
  add('Their leader', traitSum(them, 'relations'));
  if (sim.pact('guarantee', b, a)) add('Protects us', 25);
  if (sim.pact('peace', a, b)) add('Promised peace', 15);
  if (sim.atWar(a, b)) add('At war', -100);
  add('Shared history', state.memory[a * state.size + b]);
  return out;
}

export const opinion = (sim: Sim, a: number, b: number): number => reasons(sim, a, b).reduce((sum, r) => sum + r.value, 0);

/** Time heals: memories, promises and the fear of a world war fade. */
export function fade(sim: Sim, days: number): void {
  const { state } = sim;
  const keep = 0.9993 ** days;
  for (let i = 0; i < state.memory.length; i++) state.memory[i] *= keep;
  state.pacts = state.pacts.filter((p) => p.until > state.day && sim.nation(p.a).alive && sim.nation(p.b).alive);
  // Nobody honours a treaty with an enemy.
  state.treaties = state.treaties.filter((t) => t.until > state.day && sim.nation(t.from).alive && sim.nation(t.to).alive && !sim.atWar(t.from, t.to));
  state.tension = Math.max(0, state.tension * (1 - 0.00052 * days) - 0.0015 * days);
}

export function agree(sim: Sim, kind: PactKind, a: number, b: number, years: number): boolean {
  if (a === b || !sim.nation(a).alive || !sim.nation(b).alive || sim.atWar(a, b)) return false;
  const until = sim.state.day + Math.round(years * sim.state.yearLength);
  const old = sim.pact(kind, a, b);
  if (old) {
    old.until = Math.max(old.until, until);
    return true;
  }
  sim.state.pacts.push({ kind, a, b, until });
  if (kind === 'truce') return true;
  sim.remember(b, a, kind === 'guarantee' ? 12 : 8);
  sim.remember(a, b, 8);
  const [x, y] = [sim.nation(a), sim.nation(b)];
  sim.record('diplomacy', 0, kind === 'guarantee' ? `${x.name} promises to defend ${y.name}.` : `${x.name} and ${y.name} promise each other peace.`, [a, b]);
  return true;
}

export function factionOf(sim: Sim, nation: number): Faction | undefined {
  const { faction } = sim.nation(nation);
  return faction < 0 ? undefined : sim.state.factions.find((f) => f.id === faction);
}

export function subjectsOf(sim: Sim, nation: number): Nation[] {
  return sim.state.nations.filter((n) => n.alive && n.overlord === nation);
}

export function foundFaction(sim: Sim, nation: number, name: string, partner: number): boolean {
  const [n, other] = [sim.nation(nation), sim.nation(partner)];
  if (n.faction >= 0 || n.overlord !== NONE || nation === partner || !other.alive || other.faction >= 0 || other.overlord !== NONE) return false;
  const taken = new Set(sim.state.factions.map((f) => f.color));
  let color = 0;
  while (taken.has(color)) color++;
  const faction: Faction = { id: sim.state.nextId++, name, leader: nation, members: [], ideology: n.ideology, since: sim.state.day, color };
  sim.state.factions.push(faction);
  enter(sim, faction, n);
  enter(sim, faction, other);
  sim.record('alliance', 1, `${n.name} and ${other.name} found an alliance: the ${name}.`, [nation, partner], sim.capitalState(n));
  return true;
}

/** A nation enters an alliance together with its subjects. */
function enter(sim: Sim, faction: Faction, n: Nation): void {
  for (const m of [n, ...subjectsOf(sim, n.id)]) {
    if (m.faction === faction.id) continue;
    if (m.faction >= 0) quit(sim, m);
    m.faction = faction.id;
    faction.members.push(m.id);
  }
}

export function joinFaction(sim: Sim, nation: number, id: number): boolean {
  const faction = sim.state.factions.find((f) => f.id === id);
  const n = sim.nation(nation);
  if (!faction || n.faction === id) return false;
  if (n.faction >= 0) leaveFaction(sim, nation);
  enter(sim, faction, n);
  sim.state.pacts = sim.state.pacts.filter((p) => p.kind === 'truce' || !faction.members.includes(p.a) || !faction.members.includes(p.b));
  sim.record('alliance', 1, `${n.name} joins the ${faction.name}.`, [nation, faction.leader], sim.capitalState(n));
  return true;
}

function quit(sim: Sim, n: Nation): void {
  const { state } = sim;
  const faction = state.factions.find((f) => f.id === n.faction);
  n.faction = -1;
  if (!faction) return;
  faction.members = faction.members.filter((m) => m !== n.id);
  const free = faction.members.filter((m) => sim.nation(m).overlord === NONE);
  if (free.length < 2) {
    for (const m of faction.members) sim.nation(m).faction = -1;
    state.factions = state.factions.filter((f) => f !== faction);
    if (faction.members.length > 0) sim.record('alliance', 1, `The ${faction.name} falls apart.`, [n.id, ...faction.members]);
  } else if (faction.leader === n.id) {
    faction.leader = free.reduce((a, b) => (sim.totals.people[b] > sim.totals.people[a] ? b : a));
    faction.ideology = sim.nation(faction.leader).ideology;
  }
}

export function leaveFaction(sim: Sim, nation: number, silent = false, why = ''): boolean {
  const n = sim.nation(nation);
  const faction = factionOf(sim, nation);
  if (!faction) return false;
  if (!silent) sim.record('alliance', 1, `${n.name} leaves the ${faction.name}${why ? `, ${why}` : ''}.`, [nation, faction.leader], sim.capitalState(n));
  for (const s of subjectsOf(sim, nation)) quit(sim, s);
  quit(sim, n);
  return true;
}

/** The chances that a new government takes its nation out of an alliance, by how little it has in common with the leader. */
const [NO_FRIENDS, LITTLE_IN_COMMON, LIKE_MINDED] = [0.3, 0.1, 0.02];

/**
 * A new government looks again at its alliance. Those who took power by force, and those with nothing in common with
 * the alliance's leader, are the likeliest to walk out. When the leader changes, members who cannot stand its new
 * rulers may go.
 */
export function newRulers(sim: Sim, n: Nation, force: boolean): void {
  const faction = factionOf(sim, n.id);
  if (!faction || n.overlord !== NONE) return;
  const camp = IDEOLOGY_INFO[n.ideology].name.toLowerCase();
  const odds = (a: number, b: number) => {
    const sympathy = SYMPATHY[a][b];
    // Voters change governments more often than soldiers do, and mostly keep the old friends.
    return (sympathy < 0 ? NO_FRIENDS : sympathy < 0.4 ? LITTLE_IN_COMMON : LIKE_MINDED) * (force ? 1 : 0.3);
  };
  if (faction.leader === n.id) {
    faction.ideology = n.ideology;
    for (const m of [...faction.members]) {
      const o = sim.nation(m);
      if (m === n.id || o.overlord !== NONE || SYMPATHY[o.ideology][n.ideology] >= 0) continue;
      if (sim.rng.chance(0.5 * odds(o.ideology, n.ideology))) leaveFaction(sim, m, false, `now that the ${camp} rule ${n.name}`);
    }
    return;
  }
  if (sim.rng.chance(odds(n.ideology, sim.nation(faction.leader).ideology))) leaveFaction(sim, n.id, false, `now that the ${camp} ${force ? 'have seized power' : 'have won power'}`);
}

/** Ends an alliance for everyone in it. */
export function dissolveFaction(sim: Sim, id: number): boolean {
  const faction = sim.state.factions.find((f) => f.id === id);
  if (!faction) return false;
  for (const m of faction.members) sim.nation(m).faction = -1;
  sim.state.factions = sim.state.factions.filter((f) => f !== faction);
  sim.record('alliance', 1, `The ${faction.name} is dissolved.`, [faction.leader, ...faction.members.filter((m) => m !== faction.leader)]);
  return true;
}

/** The most of its civilian factories that a beaten nation pays to all winners together. */
const MOST_PAID = 0.4;

/**
 * A beaten nation signs. A new treaty takes the place of an old one of the same kind: for reparations, only one to the
 * same winner, as a nation can pay several. Returns the share that it pays, which may be less than asked.
 */
export function sign(sim: Sim, kind: TreatyKind, from: number, to: number, years: number, share = 0): number {
  if (from === to) return 0;
  const same = (t: { kind: TreatyKind; from: number; to: number }) => t.kind === kind && t.from === from && (kind !== 'reparations' || t.to === to);
  sim.state.treaties = sim.state.treaties.filter((t) => !same(t));
  if (kind === 'reparations') {
    const owed = sim.state.treaties.reduce((sum, t) => sum + (t.kind === 'reparations' && t.from === from ? t.share : 0), 0);
    share = Math.round(100 * Math.min(share, MOST_PAID - owed)) / 100;
    if (share <= 0) return 0;
  }
  sim.state.treaties.push({ kind, from, to, until: sim.state.day + Math.round(years * sim.state.yearLength), share });
  sim.remember(from, to, -12);
  return share;
}

/** Makes one nation the subject of another. */
export function subdue(sim: Sim, overlord: number, subject: number): void {
  const n = sim.nation(subject);
  if (overlord === subject || sim.nation(overlord).overlord === subject) return;
  if (n.faction >= 0) leaveFaction(sim, subject, true);
  for (const s of subjectsOf(sim, subject)) s.overlord = overlord;
  n.overlord = overlord;
  n.autonomy = 0.2;
  n.plot = null;
  const faction = factionOf(sim, overlord);
  if (faction) enter(sim, faction, n);
  sim.state.pacts = sim.state.pacts.filter((p) => !(p.a === subject || p.b === subject));
}

export function release(sim: Sim, subject: number, text: string): void {
  const n = sim.nation(subject);
  if (n.overlord === NONE) return;
  const { overlord } = n;
  n.overlord = NONE;
  n.autonomy = 0;
  if (n.faction >= 0) quit(sim, n);
  sim.record('diplomacy', 1, text, [subject, overlord], sim.capitalState(n));
}
