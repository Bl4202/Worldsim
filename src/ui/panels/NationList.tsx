import { useEffect, useMemo, useRef, useState } from 'react';
import { showNation } from '../../app/actions.ts';
import { useApp } from '../../app/store.ts';
import type { NationFacts } from '../../app/worldFacts.ts';
import { matches } from '../../shared/text.ts';
import { Flag } from '../Flag.tsx';
import { formatNumber, formatShort } from '../format.ts';

const ORDERS = {
  people: { name: 'People', show: (f: NationFacts) => formatShort(f.people) },
  factories: { name: 'Factories', show: (f: NationFacts) => formatNumber(f.factories) },
  areaKm2: { name: 'Area', show: (f: NationFacts) => `${formatShort(f.areaKm2)} km²` },
  wealth: { name: 'Wealth', show: (f: NationFacts) => formatNumber(f.wealth) },
} as const;
type Order = keyof typeof ORDERS | 'name';

/** Every nation, ranked by what the player picks. */
export function NationList() {
  const nations = useApp((s) => s.world?.game?.nations);
  const facts = useApp((s) => s.facts);
  const selected = useApp((s) => s.selection.nation);
  const [order, setOrder] = useState<Order>('people');
  const [filter, setFilter] = useState('');
  const list = useRef<HTMLOListElement>(null);

  const ranked = useMemo(() => {
    if (!nations || !facts) return [];
    const all = nations.map((nation, id) => ({ nation, id }));
    all.sort((a, b) => (order === 'name' ? a.nation.name.localeCompare(b.nation.name) : facts[b.id][order] - facts[a.id][order] || a.id - b.id));
    return all.map((n, i) => ({ ...n, rank: i + 1 }));
  }, [nations, facts, order]);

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
          {shown.map(({ nation, id, rank }) => (
            <li key={id}>
              <button type="button" className={id === selected ? 'chosen' : ''} aria-current={id === selected} onClick={() => showNation(id)}>
                <span className="rank">{rank}</span>
                <Flag nation={nation} width={27} />
                <span className="name">{nation.name}</span>
                <span className="number">{column.show(facts[id])}</span>
              </button>
            </li>
          ))}
        </ol>
        {shown.length === 0 && <p className="hint">No nation has “{filter}” in its name.</p>}
      </div>
    </>
  );
}
