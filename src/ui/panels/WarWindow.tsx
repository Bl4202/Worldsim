import { flyTo, showNation, showPeace, showState } from '../../app/actions.ts';
import { getApp, setApp, useApp } from '../../app/store.ts';
import { BATTLE_SIZE } from '../../sim/report.ts';
import type { PastWar, War } from '../../sim/world.ts';
import { Flag } from '../Flag.tsx';
import { formatShort } from '../format.ts';
import { Icon } from '../icons.tsx';
import { DemandList } from './PeaceWindow.tsx';
import { NationLink } from './parts.tsx';
import { Flags } from './WarList.tsx';
import { capitulation, goalText, peopleOf, sideCapitulation, sidesOf, suppliers, type Side } from './wars.ts';

/** Closes the window and looks at the hardest fighting of a war, or at the land it is about. */
function showOnMap(war: War): void {
  const { frame, game } = getApp();
  if (!frame || !game) return;
  setApp({ war: null });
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

/** Everything about one war, with the two sides facing each other; or, once it is over, how it ended. */
export function WarWindow() {
  const id = useApp((s) => s.war);
  const war = useApp((s) => s.live?.wars.find((w) => w.id === s.war));
  const talks = useApp((s) => s.live?.conferences.find((c) => c.war.id === s.war));
  const past = useApp((s) => s.pastWars.findLast((w) => w.id === s.war));
  const calendar = useApp((s) => s.calendar);
  const day = useApp((s) => Math.floor(s.day));
  const game = useApp((s) => s.game);
  const known = war ?? talks?.war ?? past;
  if (id === null || !calendar || !known) return null;
  const { name, since } = known;
  const winner = talks?.winner ?? past?.winner ?? null;
  const lead = game?.nations[winner === 'defender' ? known.defender : known.attacker]?.name;
  const result = talks ? `Peace talks, ${lead}’s side has won` : winner === null ? 'Ended without a winner' : `Victory for ${lead}`;
  const years = (from: number, to: number) => {
    const [a, b] = [calendar.date(from).year, calendar.date(to).year];
    return a === b ? String(a) : `${a}–${b}`;
  };
  return (
    <div className="war-window" role="dialog" aria-label={name}>
      <header>
        <div>
          <h2>{name}</h2>
          <small>{war ? `Since ${calendar.format(since)} · ${lasting(day - since)}` : `${years(since, past?.ended ?? day)} · ${result}`}</small>
        </div>
        <button type="button" className="btn small" aria-label="Close" title="Close" onClick={() => setApp({ war: null })}><Icon name="close" size={15} /></button>
      </header>
      {war ? <Details war={war} /> : <Over war={(talks?.war ?? past)!} winner={winner} past={past} talks={talks ? id : -1} />}
    </div>
  );
}

const lasting = (days: number) => (days < 60 ? `${Math.max(0, days)} days` : days < 730 ? `${Math.round(days / 30.4)} months` : `${Math.round(days / 365)} years`);

function Details({ war }: { war: War }) {
  const live = useApp((s) => s.live!);
  const game = useApp((s) => s.game!);
  const sides = sidesOf(war, live);
  const people = peopleOf(live);
  const color = (n: number) => `rgb(${game.nations[n]?.color.join(' ')})`;
  const all = sides[0].might + sides[1].might;
  const share = all > 0 ? (100 * sides[0].might) / all : 50;
  const total = (side: Side, of: (n: number) => number) => side.nations.reduce((sum, n) => sum + of(n), 0);
  const rows: [string, string, string][] = [
    ['Dead', ...pair((s) => formatShort(s.deaths))],
    ['Soldiers', ...pair((s) => formatShort(total(s, (n) => live.nations[n].serving)))],
    ['Divisions', ...pair((s) => String(total(s, (n) => live.nations[n].divisions.reduce((a, b) => a + b, 0))))],
    ['Capitulation', ...pair((_, attacker) => `${Math.round(100 * sideCapitulation(war, attacker, live, people))}%`)],
  ];
  function pair(of: (side: Side, attacker: boolean) => string): [string, string] {
    return [of(sides[0], true), of(sides[1], false)];
  }
  const nationName = (n: number) => game.nations[n]?.name ?? 'nobody';
  return (
    <div className="body">
      <section className="facing">
        <Leader nation={war.attacker} role="Attacking" />
        <Icon name="war" size={22} />
        <Leader nation={war.defender} role="Defending" />
      </section>
      <section>
        <table className="compare">
          <tbody>
            {rows.map(([label, attack, defence]) => <tr key={label}><td>{attack}</td><th scope="row">{label}</th><td>{defence}</td></tr>)}
          </tbody>
        </table>
        <div className="balance" role="img" aria-label={`Strength of the armies: ${Math.round(share)} to ${Math.round(100 - share)}`} title="Strength of the two sides’ armies">
          <i style={{ width: `${share}%`, background: color(war.attacker) }} /><i style={{ flex: 1, background: color(war.defender) }} />
        </div>
      </section>
      <section>
        <h3 className="label">{war.goals.length > 1 ? 'War goals' : 'War goal'}</h3>
        {war.goals.map((g, i) => (
          <p className="goal" key={i}>
            {game.nations[g.by] && <Flag nation={game.nations[g.by]} width={21} />}
            <span><b>{nationName(g.by)}</b> {goalText(g, nationName, (s) => game.states[s].name)}{g.why && ` ${g.why}`}.</span>
          </p>
        ))}
        <button type="button" className="link more" onClick={() => showOnMap(war)}>Show on the map</button>
      </section>
      <div className="columns">
        <Members war={war} side={sides[0]} label="Attackers" />
        <Members war={war} side={sides[1]} label="Defenders" />
      </div>
    </div>
  );
}

type Ended = Pick<War, 'attacker' | 'defender' | 'members' | 'goals' | 'gone'>;

/** A war that is over: who won, what it cost, what it was about and what the peace took. */
function Over({ war, winner, past, talks }: { war: Ended; winner: PastWar['winner']; past: PastWar | undefined; talks: number }) {
  const game = useApp((s) => s.game!);
  const nationName = (n: number) => game.nations[n]?.name ?? 'nobody';
  const side = (attacker: boolean) => war.members.filter((m) => m.attacker === attacker);
  const dead = (attacker: boolean) => formatShort(side(attacker).reduce((sum, m) => sum + m.deaths, war.gone?.[attacker ? 0 : 1] ?? 0));
  const outcome = (attacker: boolean) => (winner === null ? '' : (winner === 'attacker') === attacker ? ' · won' : ' · lost');
  return (
    <div className="body">
      <section className="facing">
        <Leader nation={war.attacker} role={`Attacked${outcome(true)}`} />
        <Icon name="war" size={22} />
        <Leader nation={war.defender} role={`Defended${outcome(false)}`} />
      </section>
      <section>
        <table className="compare">
          <tbody>
            <tr><td>{dead(true)}</td><th scope="row">Dead</th><td>{dead(false)}</td></tr>
            <tr><td>{side(true).length}</td><th scope="row">Nations</th><td>{side(false).length}</td></tr>
          </tbody>
        </table>
      </section>
      {war.goals.length > 0 && (
        <section>
          <h3 className="label">{war.goals.length > 1 ? 'War goals' : 'War goal'}</h3>
          {war.goals.map((g, i) => (
            <p className="goal" key={i}>
              {game.nations[g.by] && <Flag nation={game.nations[g.by]} width={21} />}
              <span><b>{nationName(g.by)}</b> {goalText(g, nationName, (s) => game.states[s].name)}{g.why && ` ${g.why}`}.</span>
            </p>
          ))}
        </section>
      )}
      {talks >= 0 ? (
        <section>
          <h3 className="label">Peace conference</h3>
          <p className="hint">The winners are still deciding what to take.</p>
          <button type="button" className="btn solid sit-in" onClick={() => showPeace(talks)}>Sit in on the peace talks</button>
        </section>
      ) : past && past.demands.length > 0 ? (
        <section>
          <h3 className="label">Peace conference</h3>
          <DemandList demands={past.demands} />
        </section>
      ) : past && past.terms.length > 0 ? (
        <section>
          <h3 className="label">Peace</h3>
          <ul className="terms">{past.terms.map((t, i) => <li key={i}>{t}</li>)}</ul>
        </section>
      ) : (
        <section><p className="hint">{winner === null ? 'Everyone kept what they had.' : 'The winners asked for nothing.'}</p></section>
      )}
      <div className="columns">
        {[true, false].map((attacker) => (
          <section key={String(attacker)} aria-label={attacker ? 'Attackers' : 'Defenders'}>
            <ul className="members">
              {side(attacker).map((m) => (
                <li key={m.nation}>
                  <NationLink nation={m.nation} />
                  <span className="number">{formatShort(m.deaths)} dead</span>
                  {m.beaten && <span className="share out">Capitulated</span>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

function Leader({ nation, role }: { nation: number; role: string }) {
  const info = useApp((s) => s.game!.nations[nation]);
  if (!info) return <span />;
  return (
    <button type="button" className="leader" onClick={() => showNation(nation)}>
      <Flag nation={info} width={66} />
      <b>{info.name}</b>
      <small>{role}</small>
    </button>
  );
}

function Members({ war, side, label }: { war: War; side: Side; label: string }) {
  const live = useApp((s) => s.live!);
  const helpers = suppliers(war, label === 'Attackers', live);
  return (
    <section aria-label={label}>
      <ul className="members">
        {side.nations.map((n) => {
          const member = war.members.find((m) => m.nation === n)!;
          const near = capitulation(n, member.beaten, live);
          return (
            <li key={n}>
              <NationLink nation={n} />
              <span className="number">{formatShort(member.deaths)} dead</span>
              {member.beaten ? <span className="share out">Capitulated</span> : (
                <span className="share" title={`Capitulation. It holds out until an enemy has ${Math.round(100 * live.nations[n].holds)}% of its victory points; now ${Math.round(100 * live.nations[n].lost)}%.`}>
                  <i><i style={{ width: `${100 * near}%`, background: near > 0.66 ? 'var(--red)' : 'var(--amber)' }} /></i>
                  <b>{Math.round(100 * near)}%</b>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {helpers.length > 0 && (
        <div className="supplies" title="Allies who have not joined the war, but send equipment">
          <small>Supplies from</small>
          <Flags nations={helpers} />
        </div>
      )}
    </section>
  );
}
