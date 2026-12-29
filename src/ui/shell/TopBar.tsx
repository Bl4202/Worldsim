import { useEffect, useRef } from 'react';
import { getApp, setApp, useApp } from '../../app/store.ts';
import type { PipelineStep } from '../../import/contents.ts';
import type { WorldMap } from '../../mapbuild/buildTerrain.ts';
import { Icon, Logo } from '../icons.tsx';
import { formatArea, formatLat, formatLon, formatMeters, formatNumber, formatPeople } from '../format.ts';
import { tensionText } from '../panels/wars.ts';
import { Search } from './Search.tsx';

const GROUPS = ['Geology', 'Climate', 'Political'] as const;

export function TopBar() {
  const world = useApp((s) => s.world);
  const tab = useApp((s) => s.tab);
  const bar = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!tab) return;
    const close = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) setApp({ tab: null });
    };
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setApp({ tab: null });
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', escape);
    };
  }, [tab]);

  if (!world) return null;
  const missing = world.steps.filter((s) => s.required && !s.present);
  const present = world.steps.filter((s) => s.present).length;
  return (
    <header className="top" ref={bar}>
      <div className="brand"><Logo /><b>WorldSim</b></div>
      <nav>
        <Tab id="world" number={1} name="World"><WorldFacts world={world} /></Tab>
        <Tab id="contents" number={2} name="Contents" count={`${present}/${world.steps.length}`}><Contents steps={world.steps} /></Tab>
      </nav>
      <Search />
      <WorldMood />
      {missing.length > 0 && (
        <button type="button" className="chip warn" onClick={() => setApp({ tab: 'contents' })}>
          This world has no nations yet
        </button>
      )}
    </header>
  );
}

/** How close the world is to a great war, and how many wars there are. */
function WorldMood() {
  const live = useApp((s) => s.live);
  const fault = useApp((s) => s.simulationError);
  if (fault) return <span className="chip bad" role="alert" title={fault}>The simulation has stopped</span>;
  if (!live) return null;
  const wars = live.wars.length;
  const tension = Math.round(live.tension);
  return (
    <button type="button" className={`chip mood ${wars > 0 ? 'at-war' : ''}`} title={`World tension ${tension}%: ${tensionText(tension).toLowerCase()}. Click for all wars and alliances.`} onClick={() => setApp({ side: 'wars' })}>
      <Icon name="globe" size={14} />{tension}%
      <Icon name="war" size={14} />{wars === 0 ? 'No wars' : wars === 1 ? '1 war' : `${wars} wars`}
    </button>
  );
}

function Tab({ id, number, name, count, children }: { id: string; number: number; name: string; count?: string; children: React.ReactNode }) {
  const open = useApp((s) => s.tab === id);
  return (
    <div className="tab">
      <button type="button" className={`btn ${open ? 'active' : ''}`} aria-expanded={open} onClick={() => setApp({ tab: open ? null : id })}>
        <kbd>{number}</kbd>{name}{count && <small>{count}</small>}<Icon name="chevron" size={11} />
      </button>
      {open && <div className="menu">{children}</div>}
    </div>
  );
}

/** What The World Crucible has put into this world, and how to add the rest. */
function Contents({ steps }: { steps: PipelineStep[] }) {
  const missing = steps.filter((s) => !s.present);
  return (
    <>
      {GROUPS.map((group) => (
        <section key={group}>
          <h4 className="label">{group}</h4>
          <ul className="steps">
            {steps.filter((s) => s.group === group).map((s) => (
              <li key={s.step} className={s.present ? 'done' : ''}>
                <span className="mark">{s.present && <Icon name="check" size={11} />}</span>
                <span><b>{s.step}</b><small>{s.gives}</small></span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {missing.length > 0 && (
        <p className="hint">
          To add {missing.length === 1 ? 'it' : 'these'}, open this world in The World Crucible, run the unticked
          {missing.length === 1 ? ' step' : ' steps'} in Simple mode, save it into the WorldSim folder, then press Load here.
        </p>
      )}
    </>
  );
}

function WorldFacts({ world }: { world: WorldMap }) {
  const { stats } = world;
  const game = useApp((s) => s.game);
  const people = useApp((s) => s.economy?.population.reduce((a, b) => a + b, 0));
  const go = (lon: number, lat: number, km?: number) => {
    setApp({ tab: null });
    getApp().map?.flyTo(lon, lat, km);
  };
  return (
    <>
      <dl className="facts">
        <dt>Name</dt><dd>{world.name}</dd>
        {game && people !== undefined && (
          <>
            <dt>People</dt><dd>{formatPeople(people)}</dd>
            <dt>Nations</dt><dd>{game.nations.filter((n) => n.states.length > 0).length}, with {formatNumber(game.states.length)} states</dd>
            <dt>Cities</dt><dd>{formatNumber(game.cities.length)}</dd>
            <dt>Provinces</dt><dd>{formatNumber(game.provinces.land)} on land, {formatNumber(game.provinces.sea)} at sea</dd>
          </>
        )}
        <dt>Diameter</dt><dd>{formatNumber(world.radiusKm * 2)} km</dd>
        <dt>Day</dt><dd>{world.dayHours} hours</dd>
        <dt>Year</dt><dd>{world.calendar.yearLength} days, {world.calendar.months.length} months</dd>
        <dt>Axial tilt</dt><dd>{world.axialTilt.toFixed(1)}°</dd>
        <dt>Land</dt><dd>{(stats.landShare * 100).toFixed(1)}%, {formatArea(stats.landKm2)}</dd>
        <dt>Highest point</dt>
        <dd><button type="button" className="link" onClick={() => go(...stats.highest, 2)}>{formatMeters(stats.maxKm)}</button></dd>
        <dt>Deepest point</dt>
        <dd><button type="button" className="link" onClick={() => go(...stats.deepest, 4)}>{formatMeters(stats.minKm)}</button></dd>
      </dl>
      <h4 className="label">Largest lands</h4>
      <ul className="lands">
        {stats.landmasses.slice(0, 5).map((l, i) => (
          <li key={i}>
            <button type="button" className="link" onClick={() => go(l.lon, l.lat, Math.max(2, Math.sqrt(l.areaKm2) / 520))}>
              {formatArea(l.areaKm2)}
            </button>
            <small>{formatLat(l.lat)}, {formatLon(l.lon)}</small>
          </li>
        ))}
      </ul>
    </>
  );
}
