import { useEffect, useRef, useState } from 'react';
import { fetchWorlds, loadHostedWorld, loadWorld } from '../app/loadWorld.ts';
import { setApp, useApp } from '../app/store.ts';
import type { WorldFile } from '../../tools/worldServer.ts';
import { formatSize } from './format.ts';
import { Icon, Logo } from './icons.tsx';

export function StartScreen() {
  const screen = useApp((s) => s.screen);
  const progress = useApp((s) => s.progress);
  const error = useApp((s) => s.error);
  const world = useApp((s) => s.world);
  const [worlds, setWorlds] = useState<WorldFile[] | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!__HOSTED__) fetchWorlds().then(setWorlds, () => setWorlds([]));
  }, []);

  return (
    <div className={`start ${world ? 'over-map' : ''}`}>
      <div className="window" role="dialog" aria-label="Open a world">
        <header>
          <Logo size={34} />
          <h1>WorldSim</h1>
          {world && screen === 'start' && (
            <button type="button" className="close" aria-label="Back to the map" onClick={() => setApp({ screen: 'map', error: null })}>
              <Icon name="close" size={18} />
            </button>
          )}
        </header>

        {screen === 'loading' ? (
          <div className="loading">
            <p>{progress.message}…</p>
            <div className="bar"><i style={{ width: `${progress.percent}%` }} /></div>
          </div>
        ) : (
          <>
            <h2>Choose a world <small>made in The World Crucible (.twc)</small></h2>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="cards">
              {__HOSTED__ && (
                <button type="button" className="card" onClick={loadHostedWorld}>
                  <strong>Forma2</strong>
                  <span>About 31 MB to download. Best in a desktop browser.</span>
                </button>
              )}
              {worlds?.map((w) => (
                <button type="button" key={w.name} className="card" onClick={() => loadWorld({ ...w, url: `/worlds/${encodeURIComponent(w.name)}` })}>
                  <strong>{w.name.replace(/\.twc$/i, '')}</strong>
                  <span>{formatSize(w.size)} · saved {new Date(w.modified).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                </button>
              ))}
              {worlds?.length === 0 && (
                <p className="hint">No worlds in the WorldSim folder yet. Save one from The World Crucible into it, or open a file below.</p>
              )}
            </div>
            <footer>
              <span className="hint">You can also drop a file anywhere on this page.</span>
              <button type="button" className="btn wide" onClick={() => picker.current?.click()}>
                <Icon name="file" /> Open another file…
              </button>
              <input ref={picker} type="file" accept=".twc" hidden onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) loadWorld({ file });
              }} />
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
