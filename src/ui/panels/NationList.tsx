import { useEffect, useMemo, useRef, useState } from 'react';
import { showNation } from '../../app/actions.ts';
import { type Live, useApp } from '../../app/store.ts';
import type { NationFacts } from '../../app/worldFacts.ts';
import { matches } from '../../shared/text.ts';
import { Flag } from '../Flag.tsx';
import { formatNumber, formatShort } from '../format.ts';
import { Icon } from '../icons.tsx';
import { warsOf } from './wars.ts';

type Column = { name: string; value(facts: NationFacts, live: Live['nations'][number] | undefined): number; show(value: number): string };
const ORDERS: Record<'people' | 'factories' | 'army' | 'areaKm2' | 'wealth', Column> = {
  people: { name: 'People', value: (f) => f.people, show: formatShort },
  factories: { name: 'Factories', value: (f) => f.factories, show: formatNumber },
  army: { name: 'Army', value: (_, n) => n?.might ?? 0, show: formatNumber },
  areaKm2: { name: 'Area', value: (f) => f.areaKm2, show: (v) => `${formatShort(v)} km²` },
  wealth: { name: 'Wealth', value: (f) => f.wealth, show: formatNumber },
};
type Order = keyof typeof ORDERS | 'name';

/** Every nation, ranked by what the player picks. */
export function NationList() {
  const nations = useApp((s) => s.game?.nations);
  const facts = useApp((s) => s.facts);
  const live = useApp((s) => s.live);
  const selected = useApp((s) => s.selection.nation);
  const [order, setOrder] = useState<Order>('people');
  const [filter, setFilter] = useState('');
  const list = useRef<HTMLOListElement>(null);

  const ranked = useMemo(() => {
    if (!nations || !facts) return [];
    const column = ORDERS[order === 'name' ? 'people' : order];
    const all = nations.map((nation, id) => ({ nation, id, value: column.value(facts[id], live?.nations[id]) })).filter((n) => n.nation.states.length > 0);
    all.sort((a, b) => (order === 'name' ? a.nation.name.localeCompare(b.nation.name) : b.value - a.value || a.id - b.id));
    return all.map((n, i) => ({ ...n, rank: i + 1, war: !!live && warsOf(n.id, live).length > 0 }));
  }, [nations, facts, live, order]);

  // Keep the chosen nation in sight when it was picked on the map.
  useEffect(() => {
    list.current?.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' });
  }, [selected, order]);

  if (!nations || !facts) return null;
  const column = ORDERS[order === 'name' ? 'people' : order];
  const shown = ranked.filter((r) => matches(r.nation.name, filter));
  return (
    <>
      <div className="list-tools">
        <input type="text" placeholder="Filter nations" aria-label="Filter nations" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <select aria-label="Sort nations by" value={order} onChange={(e) => setOrder(e.target.value as Order)}>
          {Object.entries(ORDERS).map(([id, o]) => <option key={id} value={id}>{o.name}</option>)}
          <option value="name">Name</option>
        </select>
      </div>
      <div className="scroller">
        <ol className="nation-list" ref={list}>
          {shown.map(({ nation, id, rank, value, war }) => (
            <li key={id}>
              <button type="button" className={id === selected ? 'chosen' : ''} aria-current={id === selected} onClick={() => showNation(id)}>
                <span className="rank">{rank}</span>
                <Flag nation={nation} width={27} />
                <span className="name">{nation.name}{war && <span className="fights" title="At war"><Icon name="war" size={12} /></span>}</span>
                <span className="number">{column.show(value)}</span>
              </button>
            </li>
          ))}
        </ol>
        {shown.length === 0 && <p className="hint">No nation has “{filter}” in its name.</p>}
      </div>
    </>
  );
}
