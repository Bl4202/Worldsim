import { useState } from 'react';
import { showCity, showNation, showState } from '../../app/actions.ts';
import { useApp } from '../../app/store.ts';
import { rankOf, type RankedFact } from '../../app/worldFacts.ts';
import { formalName } from '../../content/governments.ts';
import { ArmyGroup, DiplomacyGroup, PoliticsGroup, Situation } from './NationLife.tsx';
import { Flag } from '../Flag.tsx';
import { capitalize, formatArea, formatNumber, formatPeople, formatShort, ordinal } from '../format.ts';
import { Icon } from '../icons.tsx';
import { BUILDINGS, Cities, Group, Materials, SplitBar, Stat } from './parts.tsx';

const FEW = 6;

export function NationPanel() {
  const game = useApp((s) => s.game);
  const economy = useApp((s) => s.economy);
  const facts = useApp((s) => s.facts);
  const { nation: n } = useApp((s) => s.selection);
  const nation = game?.nations[n];
  if (!game || !economy || !facts || !nation) return <p className="hint">Right-click a nation on the map, or pick one from the Nations list.</p>;

  const living = game.nations.filter((o) => o.states.length > 0).length;
  if (nation.states.length === 0) {
    return (
      <>
        <header className="title large"><Flag nation={nation} width={84} /><div><h2>{nation.name}</h2><p>No longer exists</p></div></header>
        <p className="hint">This nation has lost all its land. It can rise again where its people still live.</p>
      </>
    );
  }
  const f = facts[n];
  const place = (key: RankedFact) => `${ordinal(rankOf(facts, n, key))} of ${living}`;
  const industry = BUILDINGS.map((b) => ({ ...b, value: f[b.id] }));
  const largest = nation.states.flatMap((s) => game.states[s].cities).sort((a, b) => economy.cityPopulation[b] - economy.cityPopulation[a]).slice(0, FEW);
  const states = [...nation.states].sort((a, b) => economy.population[b] - economy.population[a]);
  return (
    <>
      <header className="title large">
        <Flag nation={nation} width={84} />
        <div>
          <h2>{nation.name}</h2>
          <p>{formalName(nation.name, nation.government)}</p>
        </div>
      </header>
      <Situation id={n} />
      <dl className="facts">
        <dt>Government</dt><dd>{capitalize(nation.government)}</dd>
        <dt>Capital</dt>
        <dd>{nation.capital >= 0 ? <button type="button" className="link" onClick={() => showCity(nation.capital)}>{game.cities[nation.capital].name}</button> : 'None'}</dd>
        {(nation.seat ?? -1) >= 0 && <>
          <dt>Government in</dt>
          <dd><button type="button" className="link" onClick={() => showCity(nation.seat!)}>{game.cities[nation.seat!].name}</button> (capital occupied)</dd>
        </>}
      </dl>
      <div className="stats">
        <Stat label="People" value={formatPeople(f.people)} note={place('people')} />
        <Stat label="Factories" value={formatNumber(f.factories)} note={place('factories')} />
        <Stat label="Area" value={formatArea(f.areaKm2)} note={place('areaKm2')} />
        <Stat label="Wealth" value={`${Math.round(f.wealth)} of 100`} note={place('wealth')} />
      </div>

      <PoliticsGroup id={n} />
      <ArmyGroup id={n} />
      <DiplomacyGroup id={n} />
      <Group title="Industry">
        {f.factories > 0 && <SplitBar label="Industry" parts={industry} />}
        <ul className="industry">
          {industry.map((b) => <li key={b.id}><span style={{ color: b.color }}><Icon name={b.id} size={16} /></span>{b.name}<b>{b.value}</b></li>)}
        </ul>
      </Group>
      <Group title="Raw materials"><Materials amounts={f.resources} /></Group>
      <Group title="Largest cities"><Cities cities={largest} /></Group>
      <NationChips key={`land ${n}`} title="Neighbours by land" nations={f.landNeighbors} none="Its lands touch no other nation." />
      <NationChips key={`sea ${n}`} title="Across the water" nations={f.seaNeighbors} none="No nation shares its waters." />
      <Group title="States" note={String(states.length)}>
        <Expandable key={n} items={states} render={(s) => (
          <li key={s}>
            <button type="button" onClick={() => showState(s)}>
              <span className="name">{game.states[s].name}</span>
              <span className="number">{formatShort(economy.population[s])}</span>
            </button>
          </li>
        )} />
      </Group>
    </>
  );
}

function NationChips({ title, nations, none }: { title: string; nations: number[]; none: string }) {
  const game = useApp((s) => s.game!);
  const [all, setAll] = useState(false);
  const shown = all ? nations : nations.slice(0, FEW * 2);
  return (
    <Group title={title} note={nations.length > 0 ? String(nations.length) : undefined}>
      {nations.length === 0 && <p className="hint">{none}</p>}
      <ul className="chips">
        {shown.map((n) => (
          <li key={n}><button type="button" onClick={() => showNation(n)}><Flag nation={game.nations[n]} width={18} />{game.nations[n].name}</button></li>
        ))}
        {shown.length < nations.length && <li><button type="button" onClick={() => setAll(true)}>{nations.length - shown.length} more…</button></li>}
      </ul>
    </Group>
  );
}

function Expandable({ items, render }: { items: number[]; render(item: number): React.ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="rows">{(all ? items : items.slice(0, FEW)).map(render)}</ul>
      {items.length > FEW && <button type="button" className="link more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button>}
    </>
  );
}
