import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { flyTo, showState } from '../../app/actions.ts';
import { orderNow } from '../../app/simulation.ts';
import { getApp, setApp, setPlaying, useApp } from '../../app/store.ts';
import type { Conference, Demand, Seat, WatchPeace } from '../../sim/world.ts';
import { Flag } from '../Flag.tsx';
import { Icon } from '../icons.tsx';

/** Milliseconds between two demands while a conference plays by itself. */
const PLAY_MS = 900;

/** Where the player last put the window, and whether it was shrunk, kept for the next conference. */
let place = { x: 0, y: 0 };
let shrunk = false;

export const WATCH_CHOICES: { id: WatchPeace; name: string }[] = [
  { id: 'big', name: 'Wars of 3 or more nations' },
  { id: 'all', name: 'Every war with a winner' },
  { id: 'never', name: 'Never' },
];

/** Closes the conference window. Time runs on if it ran when the conference stopped it, and the conference then ends by itself. */
export function leavePeace(): void {
  const { peace } = getApp();
  if (!peace) return;
  setApp({ peace: null });
  if (peace.resume) setPlaying(true);
}

/** The peace conference of a war: the winners take turns, and the player can watch each demand or let it run to its end. */
export function PeaceWindow() {
  const id = useApp((s) => s.peace?.war);
  return id === undefined ? null : <Talks key={id} id={id} />;
}

function Talks({ id }: { id: number }) {
  const resume = useApp((s) => s.peace?.resume ?? false);
  const conference = useApp((s) => s.live?.conferences.find((c) => c.war.id === id));
  const past = useApp((s) => s.pastWars.findLast((w) => w.id === id));
  const game = useApp((s) => s.game);
  const [auto, setAuto] = useState(false);
  const going = conference !== undefined;
  const [small, setSmall] = useState(shrunk);
  const [at, setAt] = useState(place);
  const grip = useRef<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const shrink = () => setSmall((shrunk = !small));
  const grab = (e: PointerEvent<HTMLElement>) => {
    if ((e.target as Element).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grip.current = { x: e.clientX - at.x, y: e.clientY - at.y };
  };
  const drag = (e: PointerEvent<HTMLElement>) => {
    if (!grip.current) return;
    // The window stays on the map.
    const window = box.current!;
    const room = window.parentElement!;
    const x = Math.max(-window.offsetLeft, Math.min(room.clientWidth - window.offsetLeft - window.offsetWidth, e.clientX - grip.current.x));
    const y = Math.max(-window.offsetTop, Math.min(room.clientHeight - window.offsetTop - window.offsetHeight, e.clientY - grip.current.y));
    setAt((place = { x, y }));
  };

  // Looks at the land of the first loser when the window opens.
  useEffect(() => {
    const loser = conference && game?.nations[conference.losers[0]];
    if (loser) flyTo(loser.label.lon, loser.label.lat);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!auto || !going) return;
    const timer = setInterval(() => orderNow({ type: 'conference', war: id, finish: false }), PLAY_MS);
    return () => clearInterval(timer);
  }, [auto, going, id]);

  // Follows the talks on the map: outlines the land last asked for and goes there.
  const latest = (conference?.demands ?? past?.demands)?.findLast((d) => d.states.length > 0)?.states[0];
  useEffect(() => {
    const state = latest === undefined ? undefined : game?.states[latest];
    if (!state || !going) return;
    setApp({ selection: { nation: state.nation, state: latest! } });
    // The land goes into the middle of the wider part of the map that the window leaves free.
    const window = box.current;
    const left = window ? window.offsetLeft + at.x : 0;
    const right = window ? window.parentElement!.clientWidth - left - window.offsetWidth : 0;
    const covered = !window || small ? 0 : right >= left ? left + window.offsetWidth : -(window.offsetWidth + right);
    getApp().map?.flyTo(state.label.lon, state.label.lat, undefined, covered);
  }, [latest]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!game || (!conference && !past)) return null;
  const war = conference?.war ?? past!;
  const winner = conference?.winner ?? past!.winner;
  const lead = winner === 'defender' ? war.defender : war.attacker;
  const seats = conference?.seats ?? past!.seats;
  const demands = conference?.demands ?? past!.demands;
  const losers = conference?.losers ?? war.members.filter((m) => winner !== null && m.attacker !== (winner === 'attacker')).map((m) => m.nation);
  const turn = conference ? nextSeat(conference) : -1;
  return (
    <div ref={box} className={`war-window peace ${small ? 'small' : ''}`} style={{ translate: `${at.x}px ${at.y}px` }} role="dialog" aria-label={`Peace conference: ${war.name}`}>
      <header title="Drag to move" onPointerDown={grab} onPointerMove={drag} onPointerUp={() => (grip.current = null)} onPointerCancel={() => (grip.current = null)}>
        <div>
          <h2>Peace conference: {war.name}</h2>
          <small>Victory for {game.nations[lead]?.name}’s side · {conference ? `turn ${demands.length + 1}` : `over after ${demands.length} ${demands.length === 1 ? 'demand' : 'demands'}`}</small>
        </div>
        <span className="tools">
          <button type="button" className="btn small" aria-expanded={!small} title={small ? 'Show the whole conference' : 'Shrink, to see the map'} onClick={shrink}>{small ? 'Expand' : 'Shrink'}</button>
          <button type="button" className="btn small" aria-label="Close" title="Close" onClick={leavePeace}><Icon name="close" size={15} /></button>
        </span>
      </header>
      <div className="body">
        {small && <p className="hint">{demands.at(-1)?.text ?? 'Nobody has asked for anything yet.'}</p>}
        {!small && <><div className="columns">
          <section>
            <h3 className="label">Winners</h3>
            {seats.map((s) => <SeatRow key={s.nation} seat={s} turn={s.nation === turn} />)}
            {seats.length === 0 && <p className="hint">Nobody to ask for anything.</p>}
          </section>
          <section>
            <h3 className="label">Losers</h3>
            {losers.map((n) => <LoserRow key={n} nation={n} war={war} />)}
          </section>
        </div>
        <section>
          <h3 className="label">Demands</h3>
          <DemandList demands={demands} />
          {demands.length === 0 && <p className="hint">{conference ? 'Nobody has asked for anything yet.' : 'Nobody asked for anything.'}</p>}
        </section></>}
        <section className="peace-bar">
          {!small && <WatchChoice />}
          <span className="grow" />
          {conference ? (
            <>
              <button type="button" className="btn" onClick={() => { setAuto(false); orderNow({ type: 'conference', war: id, finish: true }); }}>Finish now</button>
              <button type="button" className={`btn ${auto ? 'active' : ''}`} onClick={() => setAuto(!auto)}>{auto ? 'Pause' : 'Play'}</button>
              <button type="button" className="btn solid" onClick={() => orderNow({ type: 'conference', war: id, finish: false })}>Next turn</button>
            </>
          ) : (
            <button type="button" className="btn solid" onClick={leavePeace}>{resume ? 'Continue' : 'Close'}</button>
          )}
        </section>
      </div>
    </div>
  );
}

/** Whoever asks next. */
function nextSeat(c: Conference): number {
  for (let k = 0; k < c.seats.length; k++) {
    const seat = c.seats[(c.next + k) % c.seats.length];
    if (!seat.done) return seat.nation;
  }
  return -1;
}

function SeatRow({ seat, turn }: { seat: Seat; turn: boolean }) {
  const info = useApp((s) => s.game!.nations[seat.nation]);
  if (!info) return null;
  const share = seat.start > 0 ? seat.points / seat.start : 0;
  return (
    <div className={`seat ${turn ? 'turn' : ''}`}>
      <Flag nation={info} width={21} />
      <b>{info.name}</b>
      <span className="tag">{seat.goal ? 'War goal at half price' : seat.done ? 'Wants nothing more' : ''}</span>
      <span className="share">
        <i><i style={{ width: `${100 * share}%`, background: 'var(--green)' }} /></i>
        <b>{Math.round(seat.points)} of {Math.round(seat.start)} {Math.round(seat.start) === 1 ? 'point' : 'points'}</b>
      </span>
    </div>
  );
}

function LoserRow({ nation, war }: { nation: number; war: { members: { nation: number; beaten: boolean }[] } }) {
  const info = useApp((s) => s.game!.nations[nation]);
  if (!info) return null;
  const beaten = war.members.find((m) => m.nation === nation)?.beaten;
  const left = info.states.length;
  return (
    <div className="seat">
      <Flag nation={info} width={21} />
      <b>{info.name}</b>
      <span />
      <small>{left === 0 ? 'No land left' : `${left} ${left === 1 ? 'state' : 'states'} left`}{beaten ? ' · capitulated' : ''}</small>
    </div>
  );
}

/** Every demand of a conference, in the order they were made. Clicking one looks at the land. */
export function DemandList({ demands }: { demands: Demand[] }) {
  const nations = useApp((s) => s.game!.nations);
  if (demands.length === 0) return null;
  return (
    <ol className="demands">
      {demands.map((d, i) => (
        <li key={i}>
          <button type="button" disabled={d.states.length === 0} onClick={() => showState(d.states[0])} title={d.states.length > 0 ? 'Look at this land' : undefined}>
            <span className="n">{i + 1}</span>
            {nations[d.nation] ? <Flag nation={nations[d.nation]} width={18} /> : <span />}
            <span>{d.text}{d.kind === 'goal' && <em className="goal-tag"> war goal</em>}</span>
            <em>{d.cost > 0 ? `${Math.round(d.cost * 10) / 10} pts` : 'free'}</em>
          </button>
        </li>
      ))}
    </ol>
  );
}

export function WatchChoice() {
  const watch = useApp((s) => s.watchPeace);
  return (
    <label className="watch-choice">
      Stop the game for peace conferences
      <select value={watch} onChange={(e) => setApp({ watchPeace: e.target.value as WatchPeace })}>
        {WATCH_CHOICES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </label>
  );
}
