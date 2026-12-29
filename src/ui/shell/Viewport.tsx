import { useEffect, useRef } from 'react';
import { clickMap, clearSelection, stateAt } from '../../app/actions.ts';
import { getApp, mapStyle, setApp, setProjection, useApp } from '../../app/store.ts';
import type { WorldMap } from '../../mapbuild/buildTerrain.ts';
import { GameMap } from '../../render/gameMap.ts';
import { Icon } from '../icons.tsx';
import { Legend } from '../panels/Legend.tsx';
import { NationPanel } from '../panels/NationPanel.tsx';
import { StatePanel } from '../panels/StatePanel.tsx';
import { WorldData } from '../panels/WorldData.tsx';
import { MapMarks } from './MapMarks.tsx';
import { MapTooltip } from './MapTooltip.tsx';
import { ModeBar } from './ModeBar.tsx';
import { SidePulls } from './SidePanel.tsx';

const DRAWERS = [
  { id: 'nation', name: 'Nation', needsNations: true },
  { id: 'state', name: 'State', needsNations: true },
  { id: 'legend', name: 'Legend', needsNations: false },
  { id: 'data', name: 'World Data', needsNations: false },
] as const;

export function Viewport({ world }: { world: WorldMap }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const panel = useApp((s) => s.panel);
  const tool = useApp((s) => s.tool);
  const selection = useApp((s) => s.selection);
  const drawer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const map = new GameMap(canvas.current!, world, mapStyle(getApp()), {
      onView: (v) =>
        setApp((s) => ({ view: { lon: v.lon, lat: v.lat, kmPerPx: v.kmPerPx, groundKmPerPx: v.groundKmPerPx, version: s.view.version + 1 } })),
      onHover: (hover, hoverProvince) => setApp({ hover, hoverProvince }),
      onClick: clickMap,
    });
    setApp({ map });
    setProjection(getApp().projection);
    const follow = () => {
      const { calendar, day } = getApp();
      if (calendar) map.setSun(calendar.sunLongitude(day), calendar.sunLatitude(day));
    };
    follow();
    const stop = useApp.subscribe((s, before) => {
      if (s.mode !== before.mode || s.resource !== before.resource || s.overlays !== before.overlays || s.guides !== before.guides) map.setStyle(mapStyle(s));
      if (s.day !== before.day) follow();
      if (s.selection !== before.selection || s.hoverProvince !== before.hoverProvince) map.setHighlight({ ...s.selection, hoveredState: stateAt(s.hoverProvince) });
    });
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && clearSelection();
    window.addEventListener('keydown', escape);
    return () => {
      stop();
      window.removeEventListener('keydown', escape);
      setApp({ map: null });
      map.dispose();
    };
  }, [world]);

  // Another nation or state starts at the top of its page.
  useEffect(() => drawer.current?.scrollTo(0, 0), [selection, panel]);

  return (
    <main className="viewport">
      <div className="stage" ref={stage}>
        <canvas ref={canvas} className={tool} aria-label="World map" />
        <MapMarks />
        <MapTooltip stage={stage} />
      </div>
      <div className={`drawer ${panel ? 'open' : ''}`}>
        {panel && (
          <div className="drawer-body" ref={drawer}>
            <button type="button" className="close" aria-label="Close" title="Close" onClick={() => setApp({ panel: null })}><Icon name="close" size={15} /></button>
            {panel === 'nation' && <NationPanel />}
            {panel === 'state' && <StatePanel />}
            {panel === 'legend' && <Legend />}
            {panel === 'data' && <WorldData world={world} />}
          </div>
        )}
        <div className="pulls">
          {DRAWERS.filter((d) => world.game || !d.needsNations).map((d) => (
            <button type="button" key={d.id} className={panel === d.id ? 'on' : ''} aria-expanded={panel === d.id} onClick={() => setApp({ panel: panel === d.id ? null : d.id })}>{d.name}</button>
          ))}
        </div>
      </div>
      <ModeBar />
      <SidePulls />
    </main>
  );
}
