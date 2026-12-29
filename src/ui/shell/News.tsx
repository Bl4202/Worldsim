import { useEffect, useRef, useState } from 'react';
import { setApp, useApp } from '../../app/store.ts';
import type { HistoryEntry } from '../../sim/world.ts';
import { Flag } from '../Flag.tsx';
import { Icon } from '../icons.tsx';
import { showEvent } from '../panels/HistoryList.tsx';

const MOST = 3;
const STAY_MS = 9000;

/** Tells of events that change the world, over the top of the map. */
export function News() {
  const history = useApp((s) => s.history);
  const nations = useApp((s) => s.game?.nations);
  const [news, setNews] = useState<{ event: HistoryEntry; until: number }[]>([]);
  const seen = useRef(history.length);

  useEffect(() => {
    if (history.length < seen.current) setNews([]);
    const big = history.slice(seen.current).filter((e) => e.weight === 2);
    seen.current = history.length;
    if (big.length > 0) setNews((old) => [...old, ...big.map((event) => ({ event, until: performance.now() + STAY_MS }))].slice(-MOST));
  }, [history]);
  useEffect(() => {
    if (news.length === 0) return;
    const timer = setTimeout(() => setNews((old) => old.filter((n) => n.until > performance.now())), Math.max(50, news[0].until - performance.now() + 20));
    return () => clearTimeout(timer);
  }, [news]);

  if (!nations || news.length === 0) return null;
  const drop = (id: number) => setNews((old) => old.filter((n) => n.event.id !== id));
  return (
    <ul className="news" aria-live="polite" aria-label="News">
      {news.map(({ event }) => (
        <li key={event.id}>
          <button type="button" className="story" onClick={() => { showEvent(event); drop(event.id); }}>
            <Icon name={event.kind} size={18} />
            <span>
              <span className="flags">{event.nations.slice(0, 6).map((n) => nations[n] && <Flag key={n} nation={nations[n]} width={21} />)}</span>
              {event.text}
            </span>
          </button>
          <button type="button" className="close" aria-label="Dismiss" title="Dismiss" onClick={() => drop(event.id)}><Icon name="close" size={12} /></button>
        </li>
      ))}
      <li className="more"><button type="button" className="link" onClick={() => setApp({ side: 'history' })}>All history</button></li>
    </ul>
  );
}
