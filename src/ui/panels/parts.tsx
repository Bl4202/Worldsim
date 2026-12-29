import type { ReactNode } from 'react';
import { showCity, showNation } from '../../app/actions.ts';
import { useApp } from '../../app/store.ts';
import { RESOURCES } from '../../mapbuild/economy.ts';
import { Flag } from '../Flag.tsx';
import { capitalize, formatNumber, formatShort } from '../format.ts';
import { Icon } from '../icons.tsx';

/** One number with its name, and what puts it into perspective. */
export function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <b>{value}</b>
      {note && <small>{note}</small>}
    </div>
  );
}

export interface Part {
  name: string;
  value: number;
  color: string;
}

/** One whole split into parts. The list next to it names them and gives the numbers. */
export function SplitBar({ parts, label }: { parts: Part[]; label: string }) {
  return (
    <div className="split" role="img" aria-label={`${label}: ${parts.map((p) => `${p.name} ${formatNumber(p.value)}`).join(', ')}`}>
      {parts.map((p) => p.value > 0 && <i key={p.name} title={`${p.name}: ${formatNumber(p.value)}`} style={{ flexGrow: p.value, background: p.color }} />)}
    </div>
  );
}

export const BUILDINGS = [
  { id: 'civilian', name: 'Civilian factories', color: '#e76624' },
  { id: 'military', name: 'Military factories', color: '#00a888' },
  { id: 'dockyards', name: 'Dockyards', color: '#338ced' },
] as const;

/** Raw materials with their amounts. `amounts` is in the order of RESOURCES. */
export function Materials({ amounts }: { amounts: ArrayLike<number> }) {
  const mined = RESOURCES.map((name, i) => ({ name, amount: amounts[i] })).filter((r) => r.amount > 0);
  if (mined.length === 0) return <p className="hint">Nothing worth mining.</p>;
  return (
    <ul className="materials">
      {mined.map((r) => (
        <li key={r.name}><Icon name={r.name} size={16} /><b>{formatNumber(r.amount)}</b><span>{capitalize(r.name)}</span></li>
      ))}
    </ul>
  );
}

export function NationLink({ nation, flag = true }: { nation: number; flag?: boolean }) {
  const info = useApp((s) => s.game?.nations[nation]);
  if (!info) return <span>Nobody</span>;
  return (
    <button type="button" className="nation-link" onClick={() => showNation(nation)}>
      {flag && <Flag nation={info} width={21} />}
      {info.name}
    </button>
  );
}

const MAJOR_TIER = 2;

/** Cities with their people and what holding them is worth. */
export function Cities({ cities }: { cities: number[] }) {
  const game = useApp((s) => s.game!);
  const economy = useApp((s) => s.economy!);
  return (
    <ul className="rows">
      {cities.map((c) => {
        const { name, tier, nation } = game.cities[c];
        const capital = game.nations[nation]?.capital === c;
        return (
          <li key={c}>
            <button type="button" onClick={() => showCity(c)}>
              <span className={`city-mark ${capital ? 'capital' : ''}`}>{capital ? <Icon name="star" size={13} /> : <i className={tier >= MAJOR_TIER && tier < 7 ? 'large' : ''} />}</span>
              <span className="name">{name}</span>
              <span className="number">{formatShort(economy.cityPopulation[c])}</span>
              <span className="points" title="Victory points: what holding this city is worth in a war">{economy.victoryPoints[c]}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="group-box">
      <h3 className="label">{title}{note && <small>{note}</small>}</h3>
      {children}
    </section>
  );
}

/** A share from 0 to 1 as a bar with its number. */
export function Meter({ label, value, color, title }: { label: string; value: number; color: string; title?: string }) {
  const percent = Math.round(100 * Math.max(0, Math.min(1, value)));
  return (
    <div className="meter" title={title}>
      <span>{label}</span><b>{percent}%</b>
      <i><i style={{ width: `${percent}%`, background: color }} /></i>
    </div>
  );
}
