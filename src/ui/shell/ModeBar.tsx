import { allianceColor, INDEPENDENT, isScale, MAP_MODES, RELATIONS, SCALES } from '../../app/mapModes.ts';
import { setApp, useApp } from '../../app/store.ts';
import { FAMILIES } from '../../content/governments.ts';
import { IDEOLOGY_INFO } from '../../content/ideologies.ts';
import { RESOURCES } from '../../mapbuild/economy.ts';
import { capitalize } from '../format.ts';
import { Icon } from '../icons.tsx';
import { useSide } from './SidePanel.tsx';

/** Buttons over the lower right of the map: what the map shows, and what its colours mean. */
export function ModeBar() {
  const mode = useApp((s) => s.mode);
  const side = useSide();
  const hasNations = useApp((s) => !!s.game);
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
  const factions = useApp((s) => s.live?.factions);
  const chosen = useApp((s) => s.game?.nations[s.selection.nation]);
  if (mode === 'ideology') return <Kinds kinds={IDEOLOGY_INFO} />;
  if (mode === 'alliances') {
    return <Kinds kinds={[...[...(factions ?? [])].sort((a, b) => b.members.length - a.members.length).map((f) => ({ name: f.name, color: allianceColor(f.color) })), { name: 'In no alliance', color: INDEPENDENT }]} />;
  }
  if (mode === 'relations') {
    return (
      <div className="map-key">
        <b>{chosen ? `What ${chosen.name} thinks of others` : 'Click a nation to see whom it likes'}</b>
        {chosen && (
          <>
            <ol className="ramp">{RELATIONS.colors.map((c, i) => <li key={c} title={RELATIONS.names[i]}><i style={{ background: c }} /></li>)}</ol>
            <div className="ends"><span>Hatred</span><span>Friendship</span></div>
          </>
        )}
      </div>
    );
  }
  if (isScale(mode)) {
    const { title, limits, colors } = SCALES[mode];
    return (
      <div className="map-key">
        <b>{mode === 'resources' ? `${capitalize(resource)} mined per state` : title}</b>
        <ol className="ramp">{colors.map((c, i) => <li key={c}><i style={{ background: c }} />{limits[i]}{i === limits.length - 1 && '+'}</li>)}</ol>
      </div>
    );
  }
  if (mode === 'government') return <Kinds kinds={Object.values(FAMILIES)} />;
  return null;
}

const Kinds = ({ kinds }: { kinds: readonly { name: string; color: string }[] }) => (
  <div className="map-key">
    <ul>{kinds.map((k) => <li key={k.name}><i style={{ background: k.color }} />{k.name}</li>)}</ul>
  </div>
);
