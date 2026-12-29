import { useEffect, useState } from 'react';
import { loadWorld } from '../app/loadWorld.ts';
import { refreshReport, runClock } from '../app/simulation.ts';
import { useApp } from '../app/store.ts';
import { BottomBar } from './shell/BottomBar.tsx';
import { LeftRail } from './shell/LeftRail.tsx';
import { SidePanel, useSide } from './shell/SidePanel.tsx';
import { TopBar } from './shell/TopBar.tsx';
import { Viewport } from './shell/Viewport.tsx';
import { StartScreen } from './StartScreen.tsx';

export function App() {
  const screen = useApp((s) => s.screen);
  const world = useApp((s) => s.world);
  const side = useSide();
  const dropping = useFileDrop();
  useClock();
  useFreshReports();
  useKeyboardForMap();

  return (
    <>
      {world && (
        <div className={`shell ${side ? '' : 'wide'}`}>
          <LeftRail />
          <TopBar />
          <Viewport key={world.fileName + world.stats.landKm2} world={world} />
          <SidePanel />
          <BottomBar />
        </div>
      )}
      {screen !== 'map' && <StartScreen />}
      {dropping && <div className="drop-hint">Drop your .twc file to open it</div>}
    </>
  );
}

/** Gives the keyboard back to the map after a mouse click on a button or menu, so Space always means "run or stop time". */
function useKeyboardForMap() {
  useEffect(() => {
    const letGo = (e: Event) => {
      const used = (e.target as HTMLElement).closest<HTMLElement>('button, select, input[type=range]');
      const byKeyboard = e instanceof MouseEvent && e.detail === 0;
      if (used && !byKeyboard && !(e.type === 'click' && used.matches('select'))) used.blur();
    };
    window.addEventListener('click', letGo);
    window.addEventListener('change', letGo);
    return () => {
      window.removeEventListener('click', letGo);
      window.removeEventListener('change', letGo);
    };
  }, []);
}

/** Brings the panels up to date when time stops or another nation is chosen. */
function useFreshReports() {
  const playing = useApp((s) => s.playing);
  const nation = useApp((s) => s.selection.nation);
  useEffect(() => {
    if (!playing) refreshReport();
  }, [playing, nation]);
}

/** Lets time run while the clock is playing. */
function useClock() {
  const playing = useApp((s) => s.playing);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let request = requestAnimationFrame(function tick(now) {
      runClock(Math.min(100, now - last));
      last = now;
      request = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(request);
  }, [playing]);
}

/** Opens a .twc file dropped anywhere on the page. */
function useFileDrop(): boolean {
  const [dropping, setDropping] = useState(false);
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      setDropping(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDropping(false);
    };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      setDropping(false);
      const file = e.dataTransfer?.files[0];
      if (file) loadWorld({ file });
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return dropping;
}
