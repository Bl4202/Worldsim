import { useState } from 'react';
import { showAlliance, showNation, showPeace, showWarDetail } from '../../app/actions.ts';
import { allianceColor } from '../../app/mapModes.ts';
import { getApp, setApp, useApp } from '../../app/store.ts';
import { IDEOLOGY_INFO } from '../../content/ideologies.ts';
import type { Conference, PastWar, War } from '../../sim/world.ts';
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
      {live.conferences.length > 0 && <h3 className="label">Peace talks<small>{live.conferences.length}</small></h3>}
      {live.conferences.map((c) => <TalksCard key={c.war.id} conference={c} />)}
      <PastWars />
      <h3 className="label">Alliances<small>{alliances.length || ''}</small></h3>
      {alliances.length === 0 && <p className="hint">No nations have joined forces yet.</p>}
      {alliances.map((f) => (
        <article key={f.id} className="card-box">
          <h4><i className="dot" style={{ background: allianceColor(f.color) }} /><button type="button" title="Show the details of this alliance" onClick={() => showAlliance(f.id)}>{f.name}</button></h4>
          <small>{f.members.length} members, {IDEOLOGY_INFO[f.ideology].adjective.toLowerCase()}, since {yearOf(f.since)}</small>
          <Flags nations={[f.leader, ...f.members.filter((m) => m !== f.leader && live.nations[m].overlord === NONE), ...f.members.filter((m) => m !== f.leader && live.nations[m].overlord !== NONE)]} />
        </article>
      ))}
      {alliances.length > 0 && <button type="button" className="link more" onClick={() => setApp({ mode: 'alliances' })}>Show them on the map</button>}
    </div>
  );
}

const yearOf = (day: number) => getApp().calendar?.date(day).year ?? '';

function TalksCard({ conference: c }: { conference: Conference }) {
  const game = useApp((s) => s.game!);
  const lead = game.nations[c.winner === 'defender' ? c.war.defender : c.war.attacker]?.name;
  const asked = c.demands.length;
  return (
    <article className="card-box talks">
      <h4><button type="button" title="Show the details of this war" onClick={() => showWarDetail(c.war.id)}>{c.war.name}</button></h4>
      <small>{lead}’s side has won · {asked === 0 ? 'nothing asked yet' : `${asked} ${asked === 1 ? 'demand' : 'demands'} so far`}</small>
      <button type="button" className="btn small" onClick={() => showPeace(c.war.id)}>Sit in</button>
    </article>
  );
}

const SHOWN_WARS = 8;

/** Wars that are over, the latest first. */
function PastWars() {
  const past = useApp((s) => s.pastWars);
  const [all, setAll] = useState(false);
  if (past.length === 0) return null;
  const shown = past.slice(all ? 0 : -SHOWN_WARS).reverse();
  return (
    <>
      <h3 className="label">Past wars<small>{past.length}</small></h3>
      <ul className="past">{shown.map((w) => <PastRow key={w.id} war={w} />)}</ul>
      {past.length > SHOWN_WARS && <button type="button" className="link more" onClick={() => setAll(!all)}>{all ? 'Show only the latest' : `Show all ${past.length}`}</button>}
    </>
  );
}

function PastRow({ war: w }: { war: PastWar }) {
  const name = useApp((s) => s.game!.nations[w.winner === 'defender' ? w.defender : w.attacker]?.name);
  const [from, to] = [yearOf(w.since), yearOf(w.ended)];
  return (
    <li>
      <button type="button" title="Show how this war went" onClick={() => showWarDetail(w.id)}>
        <b>{w.name}</b>
        <small>{from === to ? from : `${from}–${to}`}</small>
        <span className="won">{w.winner === null ? 'No winner' : `Victory for ${name}`}</span>
        <small>{formatPeople(w.members.reduce((sum, m) => sum + m.deaths, (w.gone?.[0] ?? 0) + (w.gone?.[1] ?? 0)))} dead</small>
      </button>
    </li>
  );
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
      <h4><button type="button" title="Show the details of this war" onClick={() => showWarDetail(war.id)}>{war.name}</button></h4>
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
