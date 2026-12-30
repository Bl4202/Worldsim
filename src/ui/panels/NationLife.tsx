import { showAlliance } from '../../app/actions.ts';
import { allianceColor } from '../../app/mapModes.ts';
import { getApp, setApp, useApp } from '../../app/store.ts';
import { DIVISIONS, EQUIPMENT, EQUIPMENT_INFO } from '../../content/forces.ts';
import { IDEOLOGY_INFO } from '../../content/ideologies.ts';
import { CONSCRIPTION, ECONOMY } from '../../content/laws.ts';
import { titleOf, TRAITS } from '../../content/leaders.ts';
import { NONE } from '../../mapbuild/grid.ts';
import type { NationReport, Opinion } from '../../sim/report.ts';
import type { Goal } from '../../sim/world.ts';
import { formatNumber, formatPeople, formatShort } from '../format.ts';
import { Icon } from '../icons.tsx';
import { Group, Meter, NationLink, SplitBar } from './parts.tsx';
import { warsOf } from './wars.ts';
import { WarCard } from './WarList.tsx';

const FEW = 4;

const useNation = (id: number): NationReport | undefined => useApp((s) => s.live?.nations[id]);

/** What presses a nation most: wars, defeat, a master, an alliance. */
export function Situation({ id }: { id: number }) {
  const live = useApp((s) => s.live);
  const calendar = useApp((s) => s.calendar)!;
  const n = live?.nations[id];
  if (!live || !n) return null;
  const faction = live.factions.find((f) => f.id === n.faction);
  const subjects = live.nations.filter((o) => o.alive && o.overlord === id);
  const wars = warsOf(id, live);
  const treaties = live.treaties.filter((t) => t.from === id || (t.to === id && t.kind === 'reparations'));
  if (!faction && subjects.length === 0 && wars.length === 0 && treaties.length === 0 && n.overlord === NONE) return null;
  return (
    <div className="situation">
      {n.beaten && <p className="alarm"><Icon name="surrender" size={14} />Has surrendered and waits for peace</p>}
      {n.rebelOf !== NONE && live.nations[n.rebelOf]?.alive && <p><Icon name="rebellion" size={14} />Fights for the rule of <NationLink nation={n.rebelOf} flag={false} /></p>}
      {n.overlord !== NONE && <p><Icon name="crown" size={14} />Subject of <NationLink nation={n.overlord} /></p>}
      {faction && (
        <p><i className="dot" style={{ background: allianceColor(faction.color) }} />{faction.leader === id ? 'Leads' : 'Member of'} the {faction.name}
          <button type="button" className="link" onClick={() => showAlliance(faction.id)}>{faction.members.length} members</button></p>
      )}
      {treaties.map((t) => (
        <p key={`${t.kind} ${t.from} ${t.to}`}><Icon name={t.kind === 'reparations' ? 'wealth' : 'army'} size={14} />
          <span style={{ flex: 1 }}>{t.kind === 'disarmed' ? 'May keep only a small army' : t.from === id ? <>Pays reparations to <NationLink nation={t.to} flag={false} /></> : <>Gets reparations from <NationLink nation={t.from} flag={false} /></>} until {calendar.format(t.until)}</span></p>
      ))}
      {subjects.length > 0 && <p><Icon name="crown" size={14} />Rules over {subjects.length === 1 ? <NationLink nation={subjects[0].id} /> : `${subjects.length} subjects`}</p>}
      {wars.map((w) => <WarCard key={w.id} war={w} />)}
    </div>
  );
}

export function PoliticsGroup({ id }: { id: number }) {
  const n = useNation(id);
  const calendar = useApp((s) => s.calendar)!;
  const today = useApp((s) => s.frame?.day ?? 0);
  if (!n) return null;
  const { leader } = n;
  const years = (since: number) => Math.floor((today - since) / calendar.yearLength);
  const inOffice = years(leader.since);
  const camps = n.support.map((share, i) => ({ name: IDEOLOGY_INFO[i].name, value: 100 * share, color: IDEOLOGY_INFO[i].color, id: i }));
  return (
    <Group title="Politics" note={IDEOLOGY_INFO[n.ideology].adjective}>
      <div className="leader">
        <span className="portrait" style={{ borderColor: IDEOLOGY_INFO[n.ideology].color }}>{leader.name.split(' ').map((w) => w[0]).join('').slice(0, 2)}</span>
        <div>
          <b>{titleOf(n.government, n.ideology, leader.woman)} {leader.name}</b>
          <small>{years(leader.born)} years old, {inOffice > 0 ? `${inOffice} ${inOffice === 1 ? 'year' : 'years'} in office` : 'new in office'}</small>
        </div>
      </div>
      <ul className="chips traits">
        {leader.traits.map((t) => <li key={t} title={TRAITS[t].tells}>{TRAITS[t].name}</li>)}
      </ul>
      <SplitBar label="Followers in percent" parts={camps} />
      <ul className="shares">
        {camps.map((c) => <li key={c.name} className={c.id === n.ideology ? 'rules' : ''} title={c.id === n.ideology ? 'In power' : undefined}><i style={{ background: c.color }} />{c.name}<b>{Math.round(c.value)}%</b></li>)}
      </ul>
      <Meter label="Stability" value={n.stability} color="#56c271" title="How firmly the government sits. Little of it leads to coups and civil war." />
      <Meter label="Support for war" value={n.warSupport} color="#e8a33d" title="How far the people would go for a war" />
      <dl className="facts">
        <dt>Next election</dt><dd>{n.election > 0 ? calendar.format(n.election) : 'Nobody votes here'}</dd>
        <dt>Draft</dt><dd>{CONSCRIPTION[n.conscription].name}</dd>
        <dt>Economy</dt><dd>{ECONOMY[n.economy].name}</dd>
        <dt>Political power</dt><dd>{formatNumber(n.power)}</dd>
      </dl>
    </Group>
  );
}

export function ArmyGroup({ id }: { id: number }) {
  const n = useNation(id);
  const nations = useApp((s) => s.live?.nations);
  if (!n || !nations) return null;
  const total = n.divisions.reduce((a, b) => a + b, 0);
  const rank = 1 + nations.filter((o) => o.alive && o.might > n.might).length;
  return (
    <Group title="Army" note={`${total} ${total === 1 ? 'division' : 'divisions'}, rank ${rank}`}>
      {total === 0 && <p className="hint">It has no army.</p>}
      <ul className="shares">
        {DIVISIONS.map((d, i) => n.divisions[i] > 0 && <li key={d.id}>{d.name}<b>{n.divisions[i]}</b></li>)}
        {n.recruits > 0 && <li>In training<b>{n.recruits}</b></li>}
        {n.fleet >= 1 && <li title="Fighting worth of its fleet">Naval strength<b>{formatNumber(n.fleet)}</b></li>}
      </ul>
      <dl className="facts">
        <dt>Under arms</dt><dd>{formatPeople(n.serving)}</dd>
        <dt>Can be called up</dt><dd>{formatPeople(Math.max(0, n.reserves))}</dd>
        {n.deaths > 0 && <><dt>Fallen so far</dt><dd>{formatPeople(n.deaths)}</dd></>}
      </dl>
      <p className="hint">In store: {EQUIPMENT.map((e, i) => `${formatShort(Math.max(0, n.stock[i]))} ${EQUIPMENT_INFO[e].name.toLowerCase()}`).join(', ')}.</p>
    </Group>
  );
}

const PLOTS: Record<Goal['kind'], string> = {
  claim: 'Claims land that belongs to', border: 'Demands a strip of land from', liberate: 'Wants to free the peoples under', humble: 'Wants to humble', conquer: 'Prepares to conquer', puppet: 'Wants to rule over', topple: 'Wants to bring down the government of', alliance: 'Prepares for war against the alliance of', free: 'Wants to be free of', civil: 'Wants to rule',
};

export function DiplomacyGroup({ id }: { id: number }) {
  const n = useNation(id);
  const live = useApp((s) => s.live);
  const opinions = useApp((s) => s.opinions);
  if (!n || !live) return null;
  const list = opinions?.of === id ? [...opinions.list].sort((a, b) => b.ours - a.ours) : [];
  const friends = list.filter((o) => o.ours >= 10).slice(0, FEW);
  const foes = list.filter((o) => o.ours <= -10).slice(-FEW).reverse();
  const guards = live.pacts.filter((p) => p.kind === 'guarantee' && p.b === id).map((p) => p.a);
  return (
    <Group title="Diplomacy">
      {n.plot && <p className="plot"><Icon name="war" size={14} /><span>{PLOTS[n.plot.goal.kind]} <NationLink nation={n.plot.goal.target} flag={false} />{n.plot.goal.why && ` ${n.plot.goal.why}`}</span></p>}
      {guards.length > 0 && <p className="plot"><Icon name="alliance" size={14} /><span>Protected by {guards.slice(0, 3).map((g, i) => <span key={g}>{i > 0 && ', '}<NationLink nation={g} flag={false} /></span>)}{guards.length > 3 && ` and ${guards.length - 3} more`}</span></p>}
      <div className="opinions">
        <Opinions title="Likes best" list={friends} none="Nobody yet" />
        <Opinions title="Likes least" list={foes} none="Nobody yet" />
      </div>
      <button type="button" className="link more" onClick={() => setApp({ mode: 'relations' })}>Show relations on the map</button>
    </Group>
  );
}

function Opinions({ title, list, none }: { title: string; list: Opinion[]; none: string }) {
  const nations = getApp().game?.nations;
  return (
    <div>
      <small>{title}</small>
      {list.length === 0 && <p className="hint">{none}</p>}
      {list.map((o) => (
        <div key={o.nation} className="opinion" title={o.reasons.map((r) => `${r.text} ${signed(r.value)}`).join('\n') + `\n${nations?.[o.nation]?.name} thinks of us: ${signed(o.theirs)}`}>
          <NationLink nation={o.nation} /><b style={{ color: tone(o.ours) }}>{signed(o.ours)}</b>
        </div>
      ))}
    </div>
  );
}

export const signed = (value: number): string => (value > 0 ? `+${Math.round(value)}` : `${Math.round(value)}`.replace('-', '−'));
/** Readable on the dark panels: the map's red and blue, but lighter. */
const tone = (value: number): string => (value > 0 ? '#7db4ea' : value < 0 ? '#ee8a7c' : 'inherit');
