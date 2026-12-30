import { showWarDetail } from '../../app/actions.ts';
import { allianceColor } from '../../app/mapModes.ts';
import { setApp, useApp } from '../../app/store.ts';
import { IDEOLOGY_INFO } from '../../content/ideologies.ts';
import { NONE } from '../../mapbuild/grid.ts';
import { formatShort } from '../format.ts';
import { Icon } from '../icons.tsx';
import { Group, NationLink, SplitBar, Stat } from './parts.tsx';
import { peopleOf } from './wars.ts';

/** One alliance: who is in it, what each of them brings, and the wars they are in. */
export function AlliancePanel() {
  const live = useApp((s) => s.live);
  const game = useApp((s) => s.game);
  const calendar = useApp((s) => s.calendar);
  const alliance = useApp((s) => s.live?.factions.find((f) => f.id === s.alliance));
  if (!live || !game || !calendar || !alliance) return <p className="hint">This alliance no longer exists. Pick another from the Wars list.</p>;

  const people = peopleOf(live);
  const members = [...alliance.members].sort((a, b) => Number(b === alliance.leader) - Number(a === alliance.leader) || live.nations[b].might - live.nations[a].might || a - b);
  const total = (of: (n: number) => number) => members.reduce((sum, n) => sum + of(n), 0);
  const factories = new Map<number, number>();
  live.owner.forEach((n, s) => factories.set(n, (factories.get(n) ?? 0) + live.civilian[s] + live.military[s]));
  const might = total((n) => live.nations[n].might);
  const percent = (n: number) => (might > 0 ? (100 * live.nations[n].might) / might : 0);
  const color = (n: number) => `rgb(${game.nations[n].color.join(' ')})`;
  const wars = live.wars.filter((w) => w.members.some((m) => alliance.members.includes(m.nation)));
  return (
    <>
      <header className="title large">
        <i className="dot" style={{ background: allianceColor(alliance.color) }} />
        <div>
          <h2>{alliance.name}</h2>
          <p>{members.length} members, {IDEOLOGY_INFO[alliance.ideology].adjective.toLowerCase()}, since {calendar.date(alliance.since).year}</p>
        </div>
      </header>
      <div className="stats">
        <Stat label="People" value={formatShort(total((n) => people[n]))} />
        <Stat label="Soldiers" value={formatShort(total((n) => live.nations[n].serving))} />
        <Stat label="Divisions" value={String(total((n) => live.nations[n].divisions.reduce((a, b) => a + b, 0)))} />
        <Stat label="Factories" value={String(total((n) => factories.get(n) ?? 0))} />
      </div>
      <Group title="Makeup by army strength">
        <SplitBar label="Army strength" parts={members.map((n) => ({ name: game.nations[n].name, value: Math.round(percent(n)), color: color(n) }))} />
      </Group>
      <Group title="Members">
        <ul className="members">
          {members.map((n) => (
            <li key={n}>
              <NationLink nation={n} />
              <span className="number">
                {n === alliance.leader ? 'Leader · ' : live.nations[n].overlord !== NONE ? 'Subject · ' : ''}{formatShort(people[n])} people
              </span>
              <span className="share" title="Share of the alliance’s army strength">
                <i><i style={{ width: `${percent(n)}%`, background: color(n) }} /></i>
                <b>{Math.round(percent(n))}%</b>
              </span>
            </li>
          ))}
        </ul>
      </Group>
      <Group title="Wars">
        {wars.length === 0 && <p className="hint">At peace.</p>}
        {wars.map((w) => (
          <button type="button" key={w.id} className="link" onClick={() => showWarDetail(w.id)}><Icon name="war" size={14} /> {w.name}</button>
        ))}
      </Group>
      <button type="button" className="link more" onClick={() => setApp({ mode: 'alliances' })}>Show alliances on the map</button>
    </>
  );
}
