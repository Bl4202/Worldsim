import { useEffect, useState } from 'react';
import { MAP_MODES, type MapMode } from '../../app/mapModes.ts';
import { getApp, mapStyle, type OverlayId, setApp, setOverlay, useApp } from '../../app/store.ts';
import { Icon } from '../icons.tsx';

const OVERLAYS: { id: OverlayId; name: string; needsNations?: boolean }[] = [
  { id: 'borders', name: 'Borders', needsNations: true },
  { id: 'names', name: 'Names', needsNations: true },
  { id: 'cities', name: 'Cities', needsNations: true },
  { id: 'armies', name: 'Armies and battles', needsNations: true },
  { id: 'rivers', name: 'Rivers', needsNations: true },
  { id: 'relief', name: 'Relief shading' },
  { id: 'plateLines', name: 'Plate boundaries' },
  { id: 'sunlight', name: 'Day and night' },
];

export function LayersPanel() {
  const map = useApp((s) => s.map);
  const mode = useApp((s) => s.mode);
  const overlays = useApp((s) => s.overlays);
  const hasNations = useApp((s) => !!s.game);
  const started = useApp((s) => !!s.live);
  const fastDaylight = useApp((s) => s.fastDaylight);
  const [pictures, setPictures] = useState<Record<string, string>>({});
  const useful = (item: { needsNations?: boolean }) => hasNations || !item.needsNations;

  useEffect(() => {
    if (!map) return;
    const modes = MAP_MODES.filter((m: MapMode) => getApp().game || !m.needsNations);
    setPictures(Object.fromEntries(modes.map((m) => [m.id, map.picture(mapStyle(getApp(), m.id))])));
    map.invalidate();
  }, [map, started]);

  return (
    <div className="scroller">
      <h3 className="label"><Icon name="layers" size={12} />Map modes</h3>
      <div className="modes">
        {MAP_MODES.filter(useful).map((m) => (
          <button type="button" key={m.id} className={`layer ${mode === m.id ? 'chosen' : ''}`} aria-pressed={mode === m.id} onClick={() => setApp({ mode: m.id })}>
            <span className="picture">{pictures[m.id] && <img src={pictures[m.id]} alt="" />}</span>
            <span className="name">{m.name}</span>
            <small>{m.tag}</small>
          </button>
        ))}
      </div>
      <h3 className="label">Overlays</h3>
      <ul className="overlays">
        {OVERLAYS.filter(useful).map((o) => {
          const { on, strength } = overlays[o.id];
          return (
            <li key={o.id} className={on ? '' : 'off'}>
              <button type="button" className="eye" aria-pressed={on} title={on ? 'Hide' : 'Show'} aria-label={`${on ? 'Hide' : 'Show'} ${o.name}`} onClick={() => setOverlay(o.id, { on: !on })}>
                <Icon name={on ? 'eye' : 'eyeOff'} size={15} />
              </button>
              <span className="name">{o.name}</span>
              <label className="percent">
                <input type="number" min={5} max={100} step={5} value={Math.round(strength * 100)} aria-label={`${o.name} strength`}
                  onChange={(e) => setOverlay(o.id, { on: true, strength: Math.max(0.05, Math.min(1, e.target.valueAsNumber / 100 || 0.05)) })} />%
              </label>
              {o.id === 'sunlight' && (
                <p className="note">
                  Off from 1 day a second, so the map does not flash.
                  <label><input type="checkbox" checked={fastDaylight} onChange={(e) => setApp({ fastDaylight: e.target.checked })} /> Show it anyway (flashes)</label>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
