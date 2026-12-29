import { setApp, type SidePanel as SidePanelId, useApp } from '../../app/store.ts';
import { Icon } from '../icons.tsx';
import { NationList } from '../panels/NationList.tsx';
import { LayersPanel } from './LayersPanel.tsx';

export const SIDE_PANELS: { id: SidePanelId; name: string }[] = [
  { id: 'nations', name: 'Nations' },
  { id: 'layers', name: 'Layers' },
];

/** The panel on the right that is open now. Worlds without nations only have layers. */
export const useSide = (): SidePanelId | null => useApp((s) => (s.side === 'nations' && !s.world?.game ? 'layers' : s.side));

export function SidePanel() {
  const side = useSide();
  if (!side) return null;
  return (
    <aside className="right" aria-label={side === 'nations' ? 'Nations' : 'Layers'}>
      <header>
        <h2>{side === 'nations' ? 'Nations' : 'Layers'}</h2>
        <button type="button" className="btn small" title="Hide this panel" aria-label="Hide this panel" onClick={() => setApp({ side: null })}>
          <Icon name="right" />
        </button>
      </header>
      {side === 'nations' ? <NationList /> : <LayersPanel />}
    </aside>
  );
}

/** Tabs on the right edge of the map that open and close the panel beside it. */
export function SidePulls() {
  const side = useSide();
  const hasNations = useApp((s) => !!s.world?.game);
  return (
    <div className="pulls right-edge">
      {SIDE_PANELS.filter((p) => hasNations || p.id === 'layers').map((p) => (
        <button type="button" key={p.id} className={side === p.id ? 'on' : ''} aria-expanded={side === p.id}
          title={side === p.id ? `Hide ${p.name.toLowerCase()}` : `Show ${p.name.toLowerCase()}`}
          onClick={() => setApp({ side: side === p.id ? null : p.id })}>{p.name}</button>
      ))}
    </div>
  );
}
