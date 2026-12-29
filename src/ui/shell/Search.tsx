import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { showCity, showNation, showPlace, showState } from '../../app/actions.ts';
import { useApp } from '../../app/store.ts';
import type { GameWorld } from '../../mapbuild/gameWorld.ts';
import { matchRank } from '../../shared/text.ts';
import { Flag } from '../Flag.tsx';
import { Icon } from '../icons.tsx';

interface Found {
  key: string;
  name: string;
  kind: string;
  picture: ReactNode;
  rank: number;
  go(): void;
}

const MOST_RESULTS = 9;
/** TWC also labels rock types and mineral fields, which mean little on this map. */
const HIDDEN_PLACES = new Set(['geology', 'resource', 'continent']);

function search(game: GameWorld, text: string): Found[] {
  const found: Found[] = [];
  const add = (name: string, order: number, make: () => Omit<Found, 'name' | 'rank'>) => {
    const match = matchRank(name, text);
    if (match >= 0) found.push({ name, rank: match * 10 + order, ...make() });
  };
  const flag = (nation: number) => game.nations[nation] && <Flag nation={game.nations[nation]} width={21} />;
  game.nations.forEach((n, i) => n.states.length > 0 && add(n.name, 0, () => ({ key: `n${i}`, kind: n.government, picture: flag(i), go: () => showNation(i) })));
  game.cities.forEach((c, i) => add(c.name, 2 - c.tier / 10, () => ({ key: `c${i}`, kind: `city in ${game.nations[c.nation]?.name ?? 'the wilds'}`, picture: <Icon name="city" size={16} />, go: () => showCity(i) })));
  game.states.forEach((s, i) => add(s.name, 3, () => ({ key: `s${i}`, kind: `${s.kind} of ${game.nations[s.nation]?.name ?? 'nobody'}`, picture: <Icon name="states" size={16} />, go: () => showState(i) })));
  game.places.forEach((p, i) => {
    if (HIDDEN_PLACES.has(p.type)) return;
    const water = p.type === 'ocean' || p.type === 'sea' || p.type === 'lake';
    add(p.name, 4, () => ({ key: `p${i}`, kind: p.type, picture: <Icon name={water ? 'water' : 'terrain'} size={16} />, go: () => showPlace(p) }));
  });
  return found.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name)).slice(0, MOST_RESULTS);
}

/** Finds nations, states, cities and natural places by name. */
export function Search() {
  const game = useApp((s) => s.game);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [marked, setMarked] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const results = useMemo(() => (game && open && text.trim() ? search(game, text) : []), [game, open, text]);

  useEffect(() => {
    const slash = (e: globalThis.KeyboardEvent) => {
      if (e.key !== '/' || (e.target as HTMLElement).matches?.('input, select, textarea')) return;
      e.preventDefault();
      input.current?.select();
      input.current?.focus();
    };
    window.addEventListener('keydown', slash);
    return () => window.removeEventListener('keydown', slash);
  }, []);

  if (!game) return null;
  const choose = (result: Found | undefined) => {
    if (!result) return;
    result.go();
    setText('');
    input.current?.blur();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Enter') choose(results[marked]);
    else if (e.key === 'Escape') input.current?.blur();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setMarked((m) => (results.length > 0 ? (m + step + results.length) % results.length : 0));
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div className="search">
      <Icon name="search" />
      <input ref={input} type="text" placeholder="Search nations, states, cities, seas…" value={text} spellCheck={false}
        role="combobox" aria-label="Search the world" aria-expanded={results.length > 0} aria-controls="found" aria-activedescendant={results[marked]?.key}
        onChange={(e) => { setText(e.target.value); setMarked(0); }} onKeyDown={key} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} />
      <kbd>/</kbd>
      {open && text.trim() && (
        <ul id="found" role="listbox" className="menu">
          {results.map((r, i) => (
            <li key={r.key} id={r.key} role="option" aria-selected={i === marked} onPointerEnter={() => setMarked(i)}
              onPointerDown={(e) => { e.preventDefault(); choose(r); }}>
              <span className="picture-small">{r.picture}</span>{r.name}<small>{r.kind}</small>
            </li>
          ))}
          {results.length === 0 && <li className="hint">Nothing in this world has that name.</li>}
        </ul>
      )}
    </div>
  );
}
