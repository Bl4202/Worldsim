import { type RefObject, useEffect, useRef } from 'react';
import { isScale, type MapModeId, relationName, SCALES, stateValue } from '../../app/mapModes.ts';
import { ownerOf, stateAt } from '../../app/actions.ts';
import { useApp } from '../../app/store.ts';
import { DIVISIONS } from '../../content/forces.ts';
import { IDEOLOGY_INFO } from '../../content/ideologies.ts';
import { RESOURCES } from '../../mapbuild/economy.ts';
import { NONE } from '../../mapbuild/grid.ts';
import { TERRAINS } from '../../mapbuild/provinces.ts';
import { BATTLE_SIZE, UNIT_SIZE } from '../../sim/report.ts';
import { Flag } from '../Flag.tsx';
import { capitalize, formatNumber } from '../format.ts';

const GAP = 16;

/** Says what is under the pointer, next to the pointer. */
export function MapTooltip({ stage }: { stage: RefObject<HTMLElement | null> }) {
  const game = useApp((s) => s.game);
  const province = useApp((s) => s.hoverProvince);
  const mode = useApp((s) => s.mode);
  const box = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });

  // Following the pointer happens outside React, so it costs nothing while the map moves.
  const place = () => {
    const [tip, area] = [box.current, stage.current];
    if (!tip || !area) return;
    const { x, y } = pointer.current;
    const left = x + GAP + tip.offsetWidth > area.clientWidth ? x - GAP - tip.offsetWidth : x + GAP;
    const top = Math.min(y + GAP, area.clientHeight - tip.offsetHeight - 6);
    tip.style.transform = `translate(${left}px, ${top}px)`;
  };
  useEffect(() => {
    const area = stage.current;
    if (!area) return;
    const follow = (e: PointerEvent) => {
      const { left, top } = area.getBoundingClientRect();
      pointer.current = { x: e.clientX - left, y: e.clientY - top };
      place();
    };
    area.addEventListener('pointermove', follow);
    return () => area.removeEventListener('pointermove', follow);
  }, [stage]);
  useEffect(place);

  if (!game || province === null) return null;
  const { provinces, places, states, nations } = game;
  if (province >= provinces.land) {
    const water = places[game.waterPlace[province - provinces.land]];
    const lake = province >= provinces.land + provinces.sea;
    return (
      <div className="tooltip" ref={box}>
        <b>{water?.name ?? (lake ? 'Lake' : 'Open sea')}</b>
        <small>{capitalize(water?.type ?? (lake ? 'lake' : 'sea'))}</small>
        <Troops province={province} />
      </div>
    );
  }
  const state = stateAt(province);
  if (state < 0 || state === NONE) return null;
  const owner = nations[ownerOf(state)];
  return (
    <div className="tooltip" ref={box}>
      <b>{owner && <Flag nation={owner} width={21} />}{owner?.name ?? 'Unclaimed land'}</b>
      <span>{states[state].name}</span>
      <small>{capitalize(TERRAINS[provinces.terrain[province]])}</small>
      <Occupier province={province} owner={ownerOf(state)} />
      <ModeValue mode={mode} state={state} />
      <Troops province={province} />
    </div>
  );
}

function Occupier({ province, owner }: { province: number; owner: number }) {
  const holder = useApp((s) => s.controller?.[province]);
  const nation = useApp((s) => (holder === undefined ? undefined : s.game!.nations[holder]));
  return nation && holder !== owner ? <span className="held"><Flag nation={nation} width={18} />Held by {nation.name}</span> : null;
}

/** Whose divisions stand here, and the battle they fight. */
function Troops({ province }: { province: number }) {
  const frame = useApp((s) => s.frame);
  const nations = useApp((s) => s.game!.nations);
  if (!frame) return null;
  const { units, battles } = frame;
  const armies = new Map<number, number[]>();
  for (let u = 0; u < units.length; u += UNIT_SIZE) {
    if (units[u + 3] !== province) continue;
    const kinds = armies.get(units[u + 1]) ?? DIVISIONS.map(() => 0);
    kinds[units[u + 2]]++;
    armies.set(units[u + 1], kinds);
  }
  let battle: Float32Array | null = null;
  for (let b = 0; b < battles.length; b += BATTLE_SIZE) if (battles[b] === province) battle = battles.subarray(b, b + BATTLE_SIZE);
  if (armies.size === 0 && !battle) return null;
  return (
    <ul className="troops">
      {[...armies].map(([n, kinds]) => nations[n] && (
        <li key={n}><Flag nation={nations[n]} width={18} />{kinds.map((k, i) => k > 0 && `${k} ${DIVISIONS[i].name.toLowerCase()}`).filter(Boolean).join(', ')}</li>
      ))}
      {battle && nations[battle[2]] && <li className="battle">{nations[battle[2]].name} attacks: {Math.round(100 * battle[4])}% chance to win</li>}
    </ul>
  );
}

function ModeValue({ mode, state }: { mode: MapModeId; state: number }) {
  const game = useApp((s) => s.game!);
  const live = useApp((s) => s.live);
  const opinions = useApp((s) => s.opinions);
  const economy = useApp((s) => s.economy)!;
  const resource = useApp((s) => s.resource);
  if (mode === 'government') {
    const nation = game.nations[game.states[state].nation];
    return nation ? <em>{capitalize(nation.government)}</em> : null;
  }
  const id = game.states[state].nation;
  if (mode === 'ideology') return live?.nations[id] ? <em>{IDEOLOGY_INFO[live.nations[id].ideology].adjective}</em> : null;
  if (mode === 'alliances') {
    const faction = live?.factions.find((f) => f.members.includes(id));
    return live?.nations[id] ? <em>{faction?.name ?? 'In no alliance'}</em> : null;
  }
  if (mode === 'relations') {
    const view = opinions?.list.find((o) => o.nation === id);
    return view ? <em>{relationName(view.ours)} ({view.ours > 0 && '+'}{view.ours})</em> : null;
  }
  if (!isScale(mode)) return null;
  const value = stateValue(mode, state, game, economy, resource);
  if (mode === 'wealth') return <em>Wealth {formatNumber(value)} of 100</em>;
  if (mode === 'population') return <em>{value < 10 ? value.toFixed(1) : formatNumber(value)} {SCALES[mode].unit}</em>;
  if (mode === 'industry') return <em>{value === 1 ? '1 factory' : `${value || 'No'} factories`}</em>;
  const others = RESOURCES.map((r, i) => [r, economy.resources[state * RESOURCES.length + i]] as const).filter(([r, n]) => r !== resource && n > 0);
  return (
    <>
      <em>{value ? `${value} ${resource}` : `No ${resource}`}</em>
      {others.length > 0 && <small>Also {others.map(([r, n]) => `${n} ${r}`).join(', ')}</small>}
    </>
  );
}
