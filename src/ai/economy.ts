import { ARMOURED, DIVISIONS, EQUIPMENT, EQUIPMENT_INFO, INFANTRY, MILITIA, MOTORISED } from '../content/forces.ts';
import { IDEOLOGY_INFO } from '../content/ideologies.ts';
import { CONSCRIPTION, ECONOMY, LAW_COST } from '../content/laws.ts';
import { freeFactories, reserves, roomLeft, traitSum } from '../sim/systems/economy.ts';
import { shortages } from '../sim/systems/supply.ts';
import type { Building, Nation, Sim } from '../sim/world.ts';

const EVERY_DAYS = 10;
/** Part of the people that serve in peace, and in war. */
const [PEACE_ARMY, WAR_ARMY] = [0.0036, 0.022];
/** The year when engines are good enough for trucks and tanks. */
const [TRUCKS, TANKS] = [1914, 1918];
/** Support for war that people must feel before they accept each call-up. */
const DRAFT_SUPPORT = [0, 0, 0.3, 0.42, 0.5];

/** Every nation looks after its laws, industry and army once in ten days. */
export function ministers(sim: Sim): void {
  const lacking = shortages(sim);
  for (const n of sim.living()) if ((sim.state.day + n.id) % EVERY_DAYS === 0 && !n.beaten) govern(sim, n, lacking.slice(n.id * EQUIPMENT.length, (n.id + 1) * EQUIPMENT.length));
}

/** How ready a government is to start a war, from 0 up. */
export const ambition = (n: Nation): number => Math.max(0, IDEOLOGY_INFO[n.ideology].ambition + traitSum(n, 'ambition'));

/** `lacking` is the equipment that its army is short of. */
function govern(sim: Sim, n: Nation, lacking: Float64Array): void {
  const { totals, state } = sim;
  const war = sim.fighting(n.id);
  // Whoever expects to be attacked gets ready as if the war were already there.
  const threatened = !war && sim.threats(n.id).length > 0;
  const mobilised = war || threatened;
  const lost = totals.points[n.id] > 0 ? totals.lost[n.id] / totals.points[n.id] : 0;
  const arming = mobilised || n.plot !== null || state.tension > 45;

  // ---- laws ----
  if (n.power >= LAW_COST) {
    const people = reserves(sim, n);
    let draft = mobilised ? (people < 40_000 || lost > 0.15 ? n.conscription + 1 : Math.max(2, n.conscription)) : arming ? 2 : 1;
    draft = Math.min(CONSCRIPTION.length - 1, draft);
    while (draft > 1 && n.warSupport < DRAFT_SUPPORT[draft]) draft--;
    let economy = war ? (lost > 0.1 || n.exhaustion > 0.15 ? 3 : 2) : threatened ? 2 : arming ? 1 : 0;
    while (economy > 0 && n.warSupport < ECONOMY[economy].warSupport) economy--;
    if (economy > n.economy || (!arming && economy < n.economy)) sim.queue.push({ type: 'law', nation: n.id, law: 'economy', level: economy });
    else if (draft > n.conscription || (!war && draft < n.conscription)) sim.queue.push({ type: 'law', nation: n.id, law: 'conscription', level: draft });
  }

  // ---- building ----
  const crews = Math.ceil(freeFactories(sim, n) / 15);
  if (n.projects.length < crews) {
    const [civilian, military] = [totals.civilian[n.id], totals.military[n.id]];
    const share = (mobilised ? 0.5 : arming ? 0.42 : 0.26 + 0.1 * Math.min(1, ambition(n)));
    let kind: Building = military < share * (civilian + military) ? 'military' : 'civilian';
    const roll = sim.rng.float();
    if (roll < 0.12) kind = 'infrastructure';
    else if (roll < 0.2 && sim.statesOf[n.id].some((s) => sim.map.states[s].coastal)) kind = 'dockyards';
    const where = site(sim, n, kind);
    if (where >= 0) sim.queue.push({ type: 'build', nation: n.id, kind, state: where });
  }

  // ---- army ----
  const people = totals.people[n.id];
  const men = DIVISIONS[INFANTRY].men;
  const count = totals.divisions[n.id] + n.training.length;
  const works = totals.military[n.id];
  // A treaty may allow only a small army, but nobody keeps to it once attacked.
  const allowed = !mobilised && sim.treaty('disarmed', n.id) ? 0.35 : 1;
  const goal = Math.max(1, allowed * (mobilised ? Math.min((people * WAR_ARMY) / men, 4 + works * 6) : Math.min(((people * PEACE_ARMY) / men) * (arming ? 1.9 : 1) * (1 + 0.35 * ambition(n)), 2 + works * 4)));
  if (count < goal) {
    const batch = Math.min(Math.ceil(goal * 0.12), Math.floor(reserves(sim, n) / men), Math.ceil(goal - count));
    const modern = n.tech >= TANKS;
    for (let i = 0; i < batch; i++) {
      const roll = sim.rng.float();
      const kind = works < 1 || (war && lost > 0.2 && n.stock[0] < 1500) ? MILITIA : modern && works > 6 && roll < 0.14 ? ARMOURED : n.tech >= TRUCKS && works > 5 && roll < 0.24 ? MOTORISED : INFANTRY;
      sim.queue.push({ type: 'train', nation: n.id, kind, days: DIVISIONS[kind].trainingDays });
    }
  } else if (allowed < 1 ? count > goal + 1 : !arming && count > goal * 1.4 + 1) {
    // Soldiers go home when peace holds. Their weapons go into store.
    const weakest = sim.army(n.id).filter((d) => d.battle < 0).sort((a, b) => DIVISIONS[a.kind].worth * a.strength - DIVISIONS[b.kind].worth * b.strength || a.id - b.id)[0];
    if (weakest) sim.queue.push({ type: 'disband', nation: n.id, units: [weakest.id] });
  }

  // ---- arms ----
  for (const t of n.training) DIVISIONS[t.kind].needs.forEach((need, k) => (lacking[k] += need));
  const wish = EQUIPMENT.map((e, k) => {
    if ((e === 'trucks' && n.tech < TRUCKS) || (e === 'tanks' && n.tech < TANKS)) return 0;
    const basic = [700, 28, 40, 9][k] * (2 + goal * 0.25);
    return Math.max(0, lacking[k] * 1.2 + basic - n.stock[k]) * EQUIPMENT_INFO[e].work + (k === 0 ? 50 : k === 1 ? 20 : 0);
  });
  const total = wish.reduce((a, b) => a + b, 0);
  if (wish.some((w, k) => Math.abs(w / total - n.lines[k]) > 0.08)) sim.queue.push({ type: 'lines', nation: n.id, lines: wish });
}

/** The best place for a new building, or -1. */
function site(sim: Sim, n: Nation, kind: Building): number {
  const { state, map } = sim;
  let best = -1;
  let most = 0;
  for (const s of sim.statesOf[n.id]) {
    if (sim.holder(s) !== n.id || (kind === 'dockyards' && !map.states[s].coastal)) continue;
    let score = Math.sqrt(state.population[s]) * (0.4 + state.loyalty[s]);
    const busy = n.projects.filter((p) => p.state === s).length;
    if (kind === 'infrastructure') score *= state.infrastructure[s] + busy >= 5 ? 0 : 1 / (1 + state.infrastructure[s]);
    else score *= roomLeft(sim, s) - busy > 0 ? 1 + 0.1 * state.infrastructure[s] : 0;
    if (score > most) [best, most] = [s, score];
  }
  return best;
}
