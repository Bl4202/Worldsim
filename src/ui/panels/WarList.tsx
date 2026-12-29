import { flyTo, showNation, showState } from '../../app/actions.ts';
import { allianceColor } from '../../app/mapModes.ts';
import { getApp, setApp, useApp } from '../../app/store.ts';
import { IDEOLOGY_INFO } from '../../content/ideologies.ts';
import { BATTLE_SIZE } from '../../sim/report.ts';
import type { War } from '../../sim/world.ts';
import { NONE } from '../../mapbuild/grid.ts';
import { Flag } from '../Flag.tsx';
import { formatPeople } from '../format.ts';
import { NationLink } from './parts.tsx';
import { type Side, sidesOf, tensionText } from './wars.ts';

const FEW = 5;

/** World tension, every war and every alliance. */
export function WarList() {
  const live = useApp((s) => s.live);
  if (!live) return <p className="hint">The simulation is starting.</p>;
  const wars = [...live.wars].sort((a, b) => b.members.length - a.members.length || a.since - b.since);
  const alliances = [...live.factions].sort((a, b) => b.members.length - a.members.length);
  return (
    <div className="scroller">
      <section className="tension">
        <h3 className="label">World tension<b>{Math.round(live.tension)}%</b></h3>
        <div className="gauge" role="img" aria-label={`World tension ${Math.round(live.tension)} percent`}><i style={{ width: `${live.tension}%` }} /></div>
        <small>{tensionText(live.tension)}</small>
      </section>
      <h3 className="label">Wars<small>{wars.length || ''}</small></h3>
      {wars.length === 0 && <p className="hint">Nobody is at war.</p>}
      {wars.map((w) => <WarCard key={w.id} war={w} />)}
      <h3 className="label">Alliances<small>{alliances.length || ''}</small></h3>
      {alliances.length === 0 && <p className="hint">No nations have joined forces yet.</p>}
      {alliances.map((f) => (
        <article key={f.id} className="card-box">
          <h4><i className="dot" style={{ background: allianceColor(f.color) }} />{f.name}</h4>
          <small>{f.members.length} members, {IDEOLOGY_INFO[f.ideology].adjective.toLowerCase()}, since {yearOf(f.since)}</small>
          <Flags nations={[f.leader, ...f.members.filter((m) => m !== f.leader && live.nations[m].overlord === NONE), ...f.members.filter((m) => m !== f.leader && live.nations[m].overlord !== NONE)]} />
        </article>
      ))}
      {alliances.length > 0 && <button type="button" className="link more" onClick={() => setApp({ mode: 'alliances' })}>Show them on the map</button>}
    </div>
  );
}

const yearOf = (day: number) => getApp().calendar?.date(day).year ?? '';

/** Looks at the hardest fighting of a war, or at the land it is about. */
function showWar(war: War): void {
  const { frame, game, live } = getApp();
  if (!frame || !game || !live) return;
  const sides = new Map(war.members.map((m) => [m.nation, m.attacker]));
  let best = -1;
  let most = 0;
  for (let b = 0; b < frame.battles.length; b += BATTLE_SIZE) {
    const [province, , attacker, defender, , ours, theirs] = frame.battles.subarray(b, b + BATTLE_SIZE);
    if (!sides.has(attacker) || !sides.has(defender) || ours + theirs <= most) continue;
    most = ours + theirs;
    best = province;
  }
  if (best >= 0) flyTo(game.provinces.center[best * 2], game.provinces.center[best * 2 + 1], 3);
  else {
    const goal = war.goals.find((g) => g.states.length > 0);
    if (goal) showState(goal.states[0]);
    else showNation(war.defender);
  }
}

export function WarCard({ war }: { war: War }) {
  const live = useApp((s) => s.live!);
  const [attackers, defenders] = sidesOf(war, live);
  const all = attackers.might + defenders.might;
  const share = all > 0 ? (100 * attackers.might) / all : 50;
  const game = useApp((s) => s.game!);
  const color = (n: number) => `rgb(${game.nations[n]?.color.join(' ')})`;
  return (
    <article className="card-box war">
      <h4><button type="button" title="Look at the fighting" onClick={() => showWar(war)}>{war.name}</button></h4>
      <div className="sides">
        <SideOf side={attackers} title="Attack" />
        <SideOf side={defenders} title="Defend" />
      </div>
      <div className="balance" role="img" aria-label={`Strength of the armies: ${Math.round(share)} to ${Math.round(100 - share)}`} title="Strength of the two sides’ armies">
        <i style={{ width: `${share}%`, background: color(war.attacker) }} /><i style={{ flex: 1, background: color(war.defender) }} />
      </div>
      <small>Since {getApp().calendar?.format(war.since)}</small>
    </article>
  );
}

function SideOf({ side, title }: { side: Side; title: string }) {
  return (
    <div>
      <small>{title}</small>
      <NationLink nation={side.nations[0]} />
      {side.nations.length > 1 && <Flags nations={side.nations.slice(1)} />}
      <small>{side.deaths > 0 ? `${formatPeople(side.deaths)} dead` : 'No losses yet'}</small>
    </div>
  );
}

/** A row of flags to click on. */
export function Flags({ nations }: { nations: number[] }) {
  const all = useApp((s) => s.game!.nations);
  return (
    <span className="flags">
      {nations.slice(0, FEW * 3).map((n) => all[n] && (
        <button type="button" key={n} title={all[n].name} aria-label={all[n].name} onClick={() => showNation(n)}><Flag nation={all[n]} width={20} /></button>
      ))}
      {nations.length > FEW * 3 && <small>+{nations.length - FEW * 3}</small>}
    </span>
  );
}
