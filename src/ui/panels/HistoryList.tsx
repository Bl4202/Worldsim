import { useMemo, useState } from 'react';
import { showNation, showState } from '../../app/actions.ts';
import { useApp } from '../../app/store.ts';
import type { EventKind, HistoryEntry } from '../../sim/world.ts';
import { matches } from '../../shared/text.ts';
import { Icon } from '../icons.tsx';

const TOPICS: { id: string; name: string; kinds: readonly EventKind[] | null }[] = [
  { id: 'all', name: 'Everything', kinds: null },
  { id: 'war', name: 'Wars and peace', kinds: ['war', 'peace', 'surrender', 'battle'] },
  { id: 'politics', name: 'Politics', kinds: ['politics'] },
  { id: 'diplomacy', name: 'Diplomacy', kinds: ['diplomacy', 'alliance'] },
  { id: 'rebellion', name: 'Rebellions', kinds: ['rebellion', 'birth', 'death'] },
];
const PAGE = 120;

/** Goes to where something happened. */
export function showEvent({ state, nations }: HistoryEntry): void {
  if (state >= 0) showState(state);
  else if (nations.length > 0) showNation(nations[0]);
}

/** What has happened since the game began, the latest first. */
export function HistoryList() {
  const history = useApp((s) => s.history);
  const calendar = useApp((s) => s.calendar);
  const [topic, setTopic] = useState('all');
  const [small, setSmall] = useState(false);
  const [filter, setFilter] = useState('');
  const [shown, setShown] = useState(PAGE);

  const events = useMemo(() => {
    const kinds = TOPICS.find((t) => t.id === topic)!.kinds;
    return history.filter((e) => (small || e.weight > 0) && (!kinds || kinds.includes(e.kind)) && (!filter || matches(e.text, filter))).reverse();
  }, [history, topic, small, filter]);
  if (!calendar) return null;

  let year = NaN;
  return (
    <>
      <div className="list-tools">
        <input type="text" placeholder="Filter history" aria-label="Filter history" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <select aria-label="Kind of events" value={topic} onChange={(e) => setTopic(e.target.value)}>
          {TOPICS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>
      <label className="check"><input type="checkbox" checked={small} onChange={(e) => setSmall(e.target.checked)} />Show small events, too</label>
      <div className="scroller">
        {events.length === 0 && <p className="hint">{history.length === 0 ? 'Nothing has happened yet. Press Space to let time run.' : 'Nothing like that has happened yet.'}</p>}
        <ol className="history">
          {events.slice(0, shown).map((e) => {
            const date = calendar.date(e.day);
            const first = date.year !== year;
            year = date.year;
            return (
              <li key={e.id}>
                {first && <h3 className="label">{date.year}</h3>}
                <button type="button" className={`weight-${e.weight}`} onClick={() => showEvent(e)}>
                  <Icon name={e.kind} size={14} />
                  <span>{e.text}<small>{date.day} {calendar.monthName(date.month)}</small></span>
                </button>
              </li>
            );
          })}
        </ol>
        {events.length > shown && <button type="button" className="link more" onClick={() => setShown(shown + PAGE)}>Show earlier events</button>}
      </div>
    </>
  );
}
