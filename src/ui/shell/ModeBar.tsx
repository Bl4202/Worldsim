import { isScale, MAP_MODES, SCALES } from '../../app/mapModes.ts';
import { setApp, useApp } from '../../app/store.ts';
import { FAMILIES } from '../../content/governments.ts';
import { RESOURCES } from '../../mapbuild/economy.ts';
import { capitalize } from '../format.ts';
import { Icon } from '../icons.tsx';
import { useSide } from './SidePanel.tsx';

/** Buttons over the lower right of the map: what the map shows, and what its colours mean. */
export function ModeBar() {
  const mode = useApp((s) => s.mode);
  const side = useSide();
  const hasNations = useApp((s) => !!s.world?.game);
  if (!hasNations) return null;
  return (
    <div className="mode-dock">
      <MapKey />
      {mode === 'resources' && <ResourceBar />}
      {side !== 'layers' && (
        <div className="mode-bar" role="toolbar" aria-label="Map modes">
          {MAP_MODES.map((m) => (
            <button type="button" key={m.id} className={mode === m.id ? 'on' : ''} aria-pressed={mode === m.id} title={m.name} aria-label={m.name} onClick={() => setApp({ mode: m.id })}>
              <Icon name={m.id} size={17} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ResourceBar() {
  const resource = useApp((s) => s.resource);
  return (
    <div className="mode-bar" role="toolbar" aria-label="Raw materials">
      {RESOURCES.map((r) => (
        <button type="button" key={r} className={resource === r ? 'on' : ''} aria-pressed={resource === r} title={capitalize(r)} aria-label={capitalize(r)} onClick={() => setApp({ resource: r })}>
          <Icon name={r} size={17} />
        </button>
      ))}
    </div>
  );
}

/** A short key for maps whose colours stand for amounts or kinds. The legend explains more. */
function MapKey() {
  const mode = useApp((s) => s.mode);
  const resource = useApp((s) => s.resource);
  if (isScale(mode)) {
    const { title, limits, colors } = SCALES[mode];
    return (
      <div className="map-key">
        <b>{mode === 'resources' ? `${capitalize(resource)} mined per state` : title}</b>
        <ol className="ramp">{colors.map((c, i) => <li key={c}><i style={{ background: c }} />{limits[i]}{i === limits.length - 1 && '+'}</li>)}</ol>
      </div>
    );
  }
  if (mode === 'government') {
    return (
      <div className="map-key">
        <ul>{Object.values(FAMILIES).map((f) => <li key={f.name}><i style={{ background: f.color }} />{f.name}</li>)}</ul>
      </div>
    );
  }
  return null;
}
