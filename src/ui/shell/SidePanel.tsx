import { setApp, type SidePanel as SidePanelId, useApp } from '../../app/store.ts';
import { Icon } from '../icons.tsx';
import { HistoryList } from '../panels/HistoryList.tsx';
import { NationList } from '../panels/NationList.tsx';
import { WarList } from '../panels/WarList.tsx';
import { LayersPanel } from './LayersPanel.tsx';

export const SIDE_PANELS: { id: SidePanelId; name: string }[] = [
  { id: 'nations', name: 'Nations' },
  { id: 'wars', name: 'Wars' },
  { id: 'history', name: 'History' },
  { id: 'layers', name: 'Layers' },
];

/** The panel on the right that is open now. Worlds without nations only have layers. */
export const useSide = (): SidePanelId | null => useApp((s) => (s.side && !s.game ? 'layers' : s.side));

export function SidePanel() {
  const side = useSide();
  if (!side) return null;
  const { name } = SIDE_PANELS.find((p) => p.id === side)!;
  return (
    <aside className="right" aria-label={name}>
      <header>
        <h2>{name}</h2>
        <button type="button" className="btn small" title="Hide this panel" aria-label="Hide this panel" onClick={() => setApp({ side: null })}>
          <Icon name="right" />
        </button>
      </header>
      {side === 'nations' && <NationList />}
      {side === 'wars' && <WarList />}
      {side === 'history' && <HistoryList />}
      {side === 'layers' && <LayersPanel />}
    </aside>
  );
}

/** Tabs on the right edge of the map that open and close the panel beside it. */
export function SidePulls() {
  const side = useSide();
  const hasNations = useApp((s) => !!s.game);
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
