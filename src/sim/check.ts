import { DIVISIONS } from '../content/forces.ts';
import { NONE, type Sim } from './world.ts';

/** Looks for anything that must never happen, with a line for each problem. */
export function* problems(sim: Sim): Iterable<string> {
  const { state, map, statesOf, units } = sim;
  const { nations, divisions } = state;
  const bad = (v: number, low = 0, high = Infinity) => !(v >= low && v <= high);

  // ---- land ----
  const owned = nations.map(() => 0);
  for (let s = 0; s < state.owner.length; s++) {
    const n = state.owner[s];
    if (n === NONE) continue;
    owned[n]++;
    if (!nations[n]?.alive) yield `state ${s} belongs to ${nations[n]?.name}, who is no more`;
    if (!statesOf[n].includes(s)) yield `state ${s} is missing from the list of ${nations[n].name}`;
    if (bad(state.population[s])) yield `state ${s} has ${state.population[s]} people`;
    if (bad(state.loyalty[s], 0, 1) || bad(state.damage[s], 0, 1)) yield `state ${s} has loyalty ${state.loyalty[s]} and damage ${state.damage[s]}`;
  }
  for (const [i, n] of nations.entries()) {
    if (owned[i] !== statesOf[i].length) yield `${n.name} lists ${statesOf[i].length} states but owns ${owned[i]}`;
    if (n.alive !== owned[i] > 0) yield `${n.name} is ${n.alive ? 'alive without land' : 'gone but still owns land'}`;
  }
  for (let p = 0; p < map.land; p++) {
    const [holder, owner] = [state.controller[p], state.owner[map.stateOf[p]]];
    if (owner === NONE ? holder !== NONE : !nations[holder]?.alive) yield `province ${p} is held by ${nations[holder]?.name}, who is no more`;
    else if (holder !== owner && !sim.atWar(holder, owner) && !nations[owner].beaten && !sim.isFriend(holder, owner)) yield `province ${p} of ${nations[owner].name} is held by ${nations[holder].name} in peace`;
  }

  // ---- nations ----
  for (const n of nations) {
    if (n.id !== nations.indexOf(n)) yield `${n.name} has the wrong number`;
    if (!n.alive) continue;
    for (const [k, v] of Object.entries({ power: n.power, fallen: n.fallen, deaths: n.deaths, fleet: n.fleet, menace: n.menace })) if (bad(v)) yield `${n.name} has ${v} ${k}`;
    for (const [k, v] of Object.entries({ stability: n.stability, warSupport: n.warSupport, exhaustion: n.exhaustion, autonomy: n.autonomy, defeat: n.defeat })) if (bad(v, 0, 1.1)) yield `${n.name} has ${k} ${v}`;
    if (n.stock.some((v) => bad(v))) yield `${n.name} has ${n.stock} in store`;
    if (Math.abs(n.support.reduce((a, b) => a + b, 0) - 1) > 1e-6 || n.support.some((v) => bad(v, 0, 1))) yield `${n.name} has followers ${n.support}`;
    if (Math.abs(n.lines.reduce((a, b) => a + b, 0) - 1) > 1e-6) yield `${n.name} makes ${n.lines}`;
    if (n.overlord !== NONE && (!nations[n.overlord].alive || nations[n.overlord].overlord !== NONE)) yield `${n.name} has ${nations[n.overlord].name} as overlord`;
    if (n.faction >= 0 && !state.factions.find((f) => f.id === n.faction)?.members.includes(n.id)) yield `${n.name} is not listed in its alliance`;
  }
  for (const f of state.factions) {
    if (new Set(f.members).size !== f.members.length || !f.members.includes(f.leader)) yield `the ${f.name} has members ${f.members}`;
    for (const m of f.members) if (nations[m].faction !== f.id || !nations[m].alive) yield `the ${f.name} lists ${nations[m].name}`;
  }
  for (const w of state.wars) {
    if (new Set(w.members.map((m) => m.nation)).size !== w.members.length) yield `the ${w.name} lists a nation twice`;
    if (!w.members.some((m) => m.attacker) || !w.members.some((m) => !m.attacker)) yield `the ${w.name} has only one side`;
    for (const m of w.members) if (!nations[m.nation].alive) yield `${nations[m.nation].name} is gone but still in the ${w.name}`;
  }

  // ---- armies ----
  const battles = new Set(state.battles.map((b) => b.id));
  let listed = 0;
  for (let p = 0; p < units.length; p++) {
    listed += units[p].length;
    for (const d of units[p]) if (d.province !== p || divisions.get(d.id) !== d) yield `division ${d.id} is listed in province ${p}`;
  }
  if (listed !== divisions.size) yield `${divisions.size} divisions, but ${listed} on the map`;
  for (const d of divisions.values()) {
    const n = nations[d.nation];
    if (!n.alive || n.beaten) yield `division ${d.id} fights for ${n.name}, who is ${n.alive ? 'beaten' : 'no more'}`;
    if (bad(d.org, 0, DIVISIONS[d.kind].org + 0.01) || bad(d.strength, 0, 1) || bad(d.supply, 0, 1) || bad(d.dug, 0, 1) || bad(d.skill, 0, 1)) yield `division ${d.id} has org ${d.org}, strength ${d.strength}, supply ${d.supply}`;
    if (d.arrives > 0 && d.arrives < sim.now) yield `division ${d.id} should have arrived ${sim.now - d.arrives} hours ago`;
    if (d.path.length > 0 && d.arrives === 0 && d.battle < 0) yield `division ${d.id} of ${n.name} has a way to go but does not move`;
    if (d.battle >= 0 && !battles.has(d.battle)) yield `division ${d.id} is in a battle that is over`;
  }
  for (let i = 0; i < state.memory.length; i++) if (!(state.memory[i] >= -100 && state.memory[i] <= 100)) yield `memory ${i} is ${state.memory[i]}`;
  for (const t of state.treaties) if (t.from === t.to || !(t.share >= 0 && t.share <= 0.5)) yield `a treaty of ${t.kind} binds ${t.from} to ${t.to} with ${t.share}`;
  if (bad(state.tension, 0, 100)) yield `tension is ${state.tension}`;
}

/** A number that differs as soon as anything in two games does. */
export function fingerprint(sim: Sim): string {
  let h = 0x811c9dc5;
  const bits = new DataView(new ArrayBuffer(8));
  const add = (v: number) => {
    bits.setFloat64(0, v);
    h = Math.imul(h ^ bits.getInt32(0), 0x01000193);
    h = Math.imul(h ^ bits.getInt32(4), 0x01000193);
  };
  const { state } = sim;
  for (const list of [state.owner, state.home, state.controller, state.loyalty, state.population, state.civilian, state.military, state.memory]) for (const v of list) add(v);
  for (const d of state.divisions.values()) for (const v of [d.id, d.nation, d.province, d.org, d.strength, d.supply, d.arrives]) add(v);
  for (const n of state.nations) for (const v of [n.ideology, n.stability, n.defeat, n.slump, n.power, n.fleet, n.tech, n.deaths, ...n.stock, ...n.support]) add(v);
  for (const v of [state.day, state.hour, state.tension, state.nextId, state.log.length, state.treaties.length, ...sim.rng.save()]) add(v);
  return (h >>> 0).toString(16).padStart(8, '0');
}
