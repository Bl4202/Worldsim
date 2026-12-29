import { useEffect } from 'react';
import { CLOCK_LIGHT, getApp, lightDay, setApp, setPlaying, setProjection, SPEEDS, useApp } from '../../app/store.ts';
import type { ProjectionId } from '../../render/mapView.ts';
import { formatHour } from '../../shared/calendar.ts';
import { Button, Slider } from '../controls.tsx';
import { formatLat, formatLon } from '../format.ts';

const PROJECTIONS: { id: ProjectionId; name: string }[] = [
  { id: 'globe', name: 'Globe' },
  { id: 'miller', name: 'Flat (Miller)' },
  { id: 'equirectangular', name: 'Flat (Equirectangular)' },
  { id: 'equal-area', name: 'Flat (Equal area)' },
];
const SPEED_NAMES: Record<number, string> = { 1: '1 h / s', 6: '6 h / s', 24: '1 day / s', 240: '10 days / s', 720: '30 days / s', 2400: '100 days / s' };

export function BottomBar() {
  const sliders = useApp((s) => s.sliders);
  const moved = useApp((s) => s.light !== CLOCK_LIGHT);
  return (
    <footer className="bottom">
      {sliders && (
        <div className="sliders">
          <ViewSliders />
          <TimeSliders />
        </div>
      )}
      <div className="controls">
        <div className="group">
          <Button title="Zoom out" onClick={() => getApp().map?.zoomBy(1.6)}>−</Button>
          <Button icon="home" title="Show the whole world" onClick={() => getApp().map?.home()} />
          <Button title="Zoom in" onClick={() => getApp().map?.zoomBy(1 / 1.6)}>+</Button>
        </div>
        <ProjectionMenu />
        <Clock />
        {moved && <Button icon="sun" title="The sliders have moved the sun. Click to let it follow the clock again." onClick={() => setApp({ light: CLOCK_LIGHT })}>Sun by the clock</Button>}
        <Button icon="sliders" title={sliders ? 'Hide the sliders' : 'Show the sliders for view, season and time'} active={sliders} onClick={() => setApp({ sliders: !sliders })} />
      </div>
      <div className="status"><i /> Runs on this computer <b>WorldSim 0.1</b></div>
    </footer>
  );
}

function ViewSliders() {
  const lon = useApp((s) => s.view.lon);
  const lat = useApp((s) => s.view.lat);
  return (
    <>
      <Slider label={`Centre longitude: ${formatLon(lon)}`} value={lon} min={-180} max={180} step={0.5} ticks={[-180, -90, 0, 90, 180]}
        onChange={(v) => getApp().map?.setCenter(v, lat)} />
      <Slider label={`Centre latitude: ${formatLat(lat)}`} value={lat} min={-89} max={89} step={0.5} ticks={[-89, -45, 0, 45, 89]}
        onChange={(v) => getApp().map?.setCenter(lon, v)} />
    </>
  );
}

/** In a world with nations the clock belongs to the game, so there these sliders only move the sun. */
function TimeSliders() {
  const day = useApp(lightDay);
  const calendar = useApp((s) => s.calendar);
  const light = useApp((s) => s.light);
  if (!calendar) return null;
  const { dayOfYear, hour, year } = calendar.date(day);
  const quarter = calendar.yearLength / 4;
  const equinox = calendar.spec.equinoxDay;
  return (
    <>
      <Slider label={`N: ${calendar.seasonName(day, true)} | S: ${calendar.seasonName(day, false)}`} tone="season"
        value={dayOfYear} min={0} max={calendar.yearLength - 1} step={1} ticks={[equinox, equinox + quarter, equinox + 2 * quarter, equinox + 3 * quarter - 1]}
        onChange={(v) => setApp(getApp().game ? { light: { ...light, dayOfYear: v } } : { day: calendar.dayOf(year, v, hour) })} />
      <Slider label={`Time at longitude 0: ${formatHour(hour)}`} tone="day"
        value={hour} min={0} max={calendar.dayHours - 0.01} step={0.01} ticks={[0, 0.25, 0.5, 0.75, 1].map((t) => t * (calendar.dayHours - 0.01))}
        onChange={(v) => setApp(getApp().game ? { light: { ...light, hour: v } } : { day: calendar.dayOf(year, dayOfYear, v) })} />
    </>
  );
}

function ProjectionMenu() {
  const projection = useApp((s) => s.projection);
  return (
    <label className="select">
      <span className="label">Projection</span>
      <select value={projection} onChange={(e) => setProjection(e.target.value as ProjectionId)}>
        {PROJECTIONS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  );
}

function Clock() {
  const day = useApp((s) => s.day);
  const calendar = useApp((s) => s.calendar);
  const playing = useApp((s) => s.playing);
  const speed = useApp((s) => s.speed);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || (e.target as HTMLElement).matches?.('input:not([type=range]), select, textarea, button')) return;
      e.preventDefault();
      setPlaying(!getApp().playing);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  if (!calendar) return null;
  return (
    <div className="clock">
      <output>{calendar.format(day)}<b>{formatHour(calendar.date(day).hour)}</b></output>
      <Button icon={playing ? 'pause' : 'play'} title={playing ? 'Stop time (Space)' : 'Run time (Space)'} active={playing}
        onClick={() => setPlaying(!playing)} />
      <select value={speed} aria-label="Speed" onChange={(e) => setApp({ speed: Number(e.target.value) })}>
        {SPEEDS.map((s) => <option key={s} value={s}>{SPEED_NAMES[s]}</option>)}
      </select>
    </div>
  );
}
