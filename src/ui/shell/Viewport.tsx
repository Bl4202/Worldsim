import { useEffect, useRef } from 'react';
import { getApp, mapStyle, setApp, setProjection, useApp } from '../../app/store.ts';
import type { TerrainMap } from '../../mapbuild/buildTerrain.ts';
import { GameMap } from '../../render/gameMap.ts';
import { Legend } from '../panels/Legend.tsx';
import { WorldData } from '../panels/WorldData.tsx';
import { MapMarks } from './MapMarks.tsx';

export function Viewport({ world }: { world: TerrainMap }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const panel = useApp((s) => s.panel);
  const tool = useApp((s) => s.tool);

  useEffect(() => {
    const map = new GameMap(canvas.current!, world, mapStyle(getApp()), {
      onView: (v) =>
        setApp((s) => ({ view: { lon: v.lon, lat: v.lat, kmPerPx: v.kmPerPx, groundKmPerPx: v.groundKmPerPx, version: s.view.version + 1 } })),
      onHover: (hover) => setApp({ hover }),
      onClick: (place) =>
        setApp((s) =>
          s.tool === 'ruler'
            ? { ruler: s.ruler.length === 1 ? [s.ruler[0], place] : [place] }
            : { pin: place, panel: 'data' },
        ),
    });
    setApp({ map });
    setProjection(getApp().projection);
    const follow = () => {
      const { calendar, day } = getApp();
      if (calendar) map.setSun(calendar.sunLongitude(day), calendar.sunLatitude(day));
    };
    follow();
    const stop = useApp.subscribe((s, before) => {
      if (s.mode !== before.mode || s.overlays !== before.overlays || s.guides !== before.guides) map.setStyle(mapStyle(s));
      if (s.day !== before.day) follow();
    });
    return () => {
      stop();
      setApp({ map: null });
      map.dispose();
    };
  }, [world]);

  const toggle = (id: 'legend' | 'data') => setApp({ panel: panel === id ? null : id });
  return (
    <main className="viewport">
      <div className="stage">
        <canvas ref={canvas} className={tool} aria-label="World map" />
        <MapMarks />
      </div>
      <div className={`drawer ${panel ? 'open' : ''}`}>
        {panel && <div className="drawer-body">{panel === 'legend' ? <Legend /> : <WorldData world={world} />}</div>}
        <div className="pulls">
          <button type="button" className={panel === 'legend' ? 'on' : ''} aria-expanded={panel === 'legend'} onClick={() => toggle('legend')}>Legend</button>
          <button type="button" className={panel === 'data' ? 'on' : ''} aria-expanded={panel === 'data'} onClick={() => toggle('data')}>World Data</button>
        </div>
      </div>
    </main>
  );
}
