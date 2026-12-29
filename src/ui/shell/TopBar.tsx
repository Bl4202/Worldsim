import { useEffect, useRef } from 'react';
import { getApp, setApp, useApp } from '../../app/store.ts';
import type { PipelineStep } from '../../import/contents.ts';
import type { TerrainMap } from '../../mapbuild/buildTerrain.ts';
import { Icon, Logo } from '../icons.tsx';
import { formatArea, formatLat, formatLon, formatMeters, formatNumber } from '../format.ts';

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
  return (
    <header className="top" ref={bar}>
      <div className="brand"><Logo /><b>WorldSim</b></div>
      <nav>
        <Tab id="world" number={1} name="World"><WorldFacts world={world} /></Tab>
        {GROUPS.map((group, i) => {
          const steps = world.steps.filter((s) => s.group === group);
          return (
            <Tab key={group} id={group} number={i + 2} name={group} count={`${steps.filter((s) => s.present).length}/${steps.length}`}>
              <StepList steps={steps} />
            </Tab>
          );
        })}
      </nav>
      {missing.length > 0 ? (
        <button type="button" className="chip warn" onClick={() => setApp({ tab: 'Political' })}>
          This world has no nations yet
        </button>
      ) : (
        <span className="chip good"><Icon name="check" size={12} /> Nations found</span>
      )}
    </header>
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

function StepList({ steps }: { steps: PipelineStep[] }) {
  const missing = steps.filter((s) => !s.present);
  return (
    <>
      <ul className="steps">
        {steps.map((s) => (
          <li key={s.step} className={s.present ? 'done' : ''}>
            <span className="mark">{s.present && <Icon name="check" size={11} />}</span>
            <span><b>{s.step}</b><small>{s.gives}</small></span>
          </li>
        ))}
      </ul>
      {missing.length > 0 && (
        <p className="hint">
          To add {missing.length === 1 ? 'it' : 'these'}, open this world in The World Crucible, run the unticked
          {missing.length === 1 ? ' step' : ' steps'} in Simple mode, save it into the WorldSim folder, then press Load here.
        </p>
      )}
    </>
  );
}

function WorldFacts({ world }: { world: TerrainMap }) {
  const { stats } = world;
  const go = (lon: number, lat: number, km?: number) => {
    setApp({ tab: null });
    getApp().map?.flyTo(lon, lat, km);
  };
  return (
    <>
      <dl className="facts">
        <dt>Name</dt><dd>{world.name}</dd>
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
