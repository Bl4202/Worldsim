import { type RefObject, useEffect, useRef } from 'react';
import { isScale, type MapModeId, SCALES, stateValue } from '../../app/mapModes.ts';
import { ownerOf, stateAt } from '../../app/actions.ts';
import { useApp } from '../../app/store.ts';
import { RESOURCES } from '../../mapbuild/economy.ts';
import { NONE } from '../../mapbuild/grid.ts';
import { TERRAINS } from '../../mapbuild/provinces.ts';
import { Flag } from '../Flag.tsx';
import { capitalize, formatNumber } from '../format.ts';

const GAP = 16;

/** Says what is under the pointer, next to the pointer. */
export function MapTooltip({ stage }: { stage: RefObject<HTMLElement | null> }) {
  const game = useApp((s) => s.world?.game);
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
    return <div className="tooltip" ref={box}><b>{water?.name ?? (lake ? 'Lake' : 'Open sea')}</b><small>{capitalize(water?.type ?? (lake ? 'lake' : 'sea'))}</small></div>;
  }
  const state = stateAt(province);
  if (state < 0 || state === NONE) return null;
  const owner = nations[ownerOf(state)];
  return (
    <div className="tooltip" ref={box}>
      <b>{owner && <Flag nation={owner} width={21} />}{owner?.name ?? 'Unclaimed land'}</b>
      <span>{states[state].name}</span>
      <small>{capitalize(TERRAINS[provinces.terrain[province]])}</small>
      <ModeValue mode={mode} state={state} />
    </div>
  );
}

function ModeValue({ mode, state }: { mode: MapModeId; state: number }) {
  const game = useApp((s) => s.world!.game!);
  const economy = useApp((s) => s.economy)!;
  const resource = useApp((s) => s.resource);
  if (mode === 'government') {
    const nation = game.nations[game.states[state].nation];
    return nation ? <em>{capitalize(nation.government)}</em> : null;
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
