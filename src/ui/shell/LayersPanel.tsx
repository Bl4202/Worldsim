import { useEffect, useState } from 'react';
import { type OverlayId, setApp, setOverlay, useApp } from '../../app/store.ts';
import type { MapModeId, MapStyle } from '../../render/mapRenderer.ts';
import { Icon } from '../icons.tsx';

const MODES: { id: MapModeId; name: string; tag: string }[] = [
  { id: 'natural', name: 'Natural', tag: 'From orbit' },
  { id: 'elevation', name: 'Elevation', tag: 'Atlas' },
  { id: 'plates', name: 'Tectonic Plates', tag: 'Geology' },
];

const OVERLAYS: { id: OverlayId; name: string; tag: string; picture: [MapModeId, Partial<MapStyle>] }[] = [
  { id: 'plateLines', name: 'Plate Boundaries', tag: 'Lines', picture: ['elevation', { plateLines: 1, relief: 0.4 }] },
  { id: 'relief', name: 'Relief Shading', tag: 'Light', picture: ['elevation', {}] },
  { id: 'sunlight', name: 'Day and Night', tag: 'Light', picture: ['natural', { sunlight: 1 }] },
];

export function LayersPanel() {
  const map = useApp((s) => s.map);
  const mode = useApp((s) => s.mode);
  const overlays = useApp((s) => s.overlays);
  const [pictures, setPictures] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!map) return;
    const next: Record<string, string> = {};
    for (const m of MODES) next[m.id] = map.picture(m.id);
    for (const o of OVERLAYS) next[o.id] = map.picture(...o.picture);
    setPictures(next);
    map.invalidate();
  }, [map]);

  return (
    <aside className="right">
      <h3 className="label"><Icon name="layers" size={12} />Map modes</h3>
      {MODES.map((m) => (
        <button type="button" key={m.id} className={`layer ${mode === m.id ? 'chosen' : ''}`} aria-pressed={mode === m.id}
          onClick={() => setApp({ mode: m.id })}>
          <Picture src={pictures[m.id]} />
          <span className="name">{m.name}</span>
          <span className="tag">{m.tag}</span>
          <span className="eye"><Icon name={mode === m.id ? 'eye' : 'eyeOff'} size={15} /></span>
        </button>
      ))}
      <h3 className="label">Overlays</h3>
      {OVERLAYS.map((o) => {
        const { on, strength } = overlays[o.id];
        return (
          <div key={o.id} className={`layer ${on ? '' : 'off'}`}>
            <Picture src={pictures[o.id]} />
            <span className="name">{o.name}</span>
            <span className="tag">{o.tag}</span>
            <button type="button" className="eye" aria-pressed={on} title={on ? 'Hide' : 'Show'} aria-label={`${on ? 'Hide' : 'Show'} ${o.name}`}
              onClick={() => setOverlay(o.id, { on: !on })}>
              <Icon name={on ? 'eye' : 'eyeOff'} size={15} />
            </button>
            <label className="percent">
              <input type="number" min={5} max={100} step={5} value={Math.round(strength * 100)} aria-label={`${o.name} strength`}
                onChange={(e) => setOverlay(o.id, { on: true, strength: Math.max(0.05, Math.min(1, e.target.valueAsNumber / 100 || 0.05)) })} />%
            </label>
          </div>
        );
      })}
    </aside>
  );
}

function Picture({ src }: { src?: string }) {
  return <span className="picture">{src && <img src={src} alt="" />}</span>;
}
