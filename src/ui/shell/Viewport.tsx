import { useEffect, useRef } from 'react';
import { clickMap, clearSelection, stateAt } from '../../app/actions.ts';
import { getApp, lightDay, type Live, mapStyle, nightHeld, repaints, setApp, setProjection, useApp } from '../../app/store.ts';
import type { WorldMap } from '../../mapbuild/buildTerrain.ts';
import { GameMap } from '../../render/gameMap.ts';
import { Icon } from '../icons.tsx';
import { AlliancePanel } from '../panels/AlliancePanel.tsx';
import { Legend } from '../panels/Legend.tsx';
import { NationPanel } from '../panels/NationPanel.tsx';
import { StatePanel } from '../panels/StatePanel.tsx';
import { leavePeace, PeaceWindow } from '../panels/PeaceWindow.tsx';
import { WarWindow } from '../panels/WarWindow.tsx';
import { WorldData } from '../panels/WorldData.tsx';
import { MapMarks } from './MapMarks.tsx';
import { PeaceMarks } from './PeaceMarks.tsx';
import { MapTooltip } from './MapTooltip.tsx';
import { ModeBar } from './ModeBar.tsx';
import { News } from './News.tsx';
import { SidePulls } from './SidePanel.tsx';

const DRAWERS = [
  { id: 'nation', name: 'Nation', needsNations: true },
  { id: 'state', name: 'State', needsNations: true },
  { id: 'legend', name: 'Legend', needsNations: false },
  { id: 'data', name: 'World Data', needsNations: false },
] as const;

export function Viewport({ world }: { world: WorldMap }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const armies = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const panel = useApp((s) => s.panel);
  const tool = useApp((s) => s.tool);
  const selection = useApp((s) => s.selection);
  const drawer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const map = new GameMap(canvas.current!, armies.current!, world, mapStyle(getApp()), {
      onView: (v) =>
        setApp((s) => ({ view: { lon: v.lon, lat: v.lat, kmPerPx: v.kmPerPx, groundKmPerPx: v.groundKmPerPx, version: s.view.version + 1 } })),
      onHover: (hover, hoverProvince) => setApp({ hover, hoverProvince }),
      onClick: clickMap,
    });
    setApp({ map });
    setProjection(getApp().projection);
    const follow = () => {
      const { calendar } = getApp();
      const day = lightDay(getApp());
      if (calendar) map.setSun(calendar.sunLongitude(day), calendar.sunLatitude(day));
    };
    follow();
    let atWar = '';
    let subjects = '';
    const showWars = (live: Live | null) => {
      const now = [...new Set(live?.wars.flatMap((w) => w.members.filter((m) => !m.beaten).map((m) => m.nation)))].sort((a, b) => a - b);
      if (now.join() !== atWar) map.setAtWar(new Set(now));
      atWar = now.join();
      const overlords = live?.nations.map((n) => n.overlord) ?? [];
      if (overlords.join() !== subjects) map.setOverlords(overlords);
      subjects = overlords.join();
    };
    // The simulation may have reported before the map was ready.
    const { game, frame, live } = getApp();
    if (game && game !== world.game) map.setWorld(game);
    map.setFrame(frame);
    showWars(live);
    const stop = useApp.subscribe((s, before) => {
      if (s.game !== before.game && s.game) map.setWorld(s.game);
      if (s.mode !== before.mode || s.overlays !== before.overlays || s.guides !== before.guides || nightHeld(s) !== nightHeld(before) || repaints(s, before)) map.setStyle(mapStyle(s));
      if (s.frame !== before.frame) map.setFrame(s.frame);
      if (s.live !== before.live) showWars(s.live);
      if (s.day !== before.day || s.light !== before.light) follow();
      if (s.selection !== before.selection || s.hoverProvince !== before.hoverProvince) map.setHighlight({ ...s.selection, hoveredState: stateAt(s.hoverProvince) });
    });
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // The peace conference and the war window lie on top, so they close first.
      if (getApp().peace !== null) leavePeace();
      else if (getApp().war !== null) setApp({ war: null });
      else clearSelection();
    };
    window.addEventListener('keydown', escape);
    return () => {
      stop();
      window.removeEventListener('keydown', escape);
      setApp({ map: null });
      map.dispose();
    };
  }, [world]);

  // Another nation or state starts at the top of its page.
  useEffect(() => {
    drawer.current?.scrollTo(0, 0);
  }, [selection, panel]);

  return (
    <main className="viewport">
      <div className="stage" ref={stage}>
        <canvas ref={canvas} className={tool} aria-label="World map" />
        <canvas ref={armies} className="armies" aria-hidden="true" />
        <MapMarks />
        <PeaceMarks />
        <News />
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
            {panel === 'alliance' && <AlliancePanel />}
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
      <WarWindow />
      <PeaceWindow />
    </main>
  );
}
