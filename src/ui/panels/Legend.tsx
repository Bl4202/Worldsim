import { useApp } from '../../app/store.ts';
import { groundColor } from '../../mapbuild/groundColor.ts';
import { areaColor, BOUNDARY_COLORS, LAND_STOPS, SEA_STOPS, type Stop } from '../../render/palette.ts';
import { formatMeters } from '../format.ts';

/** Yearly temperature (°C) and rain (mm) that stand for each kind of land. */
const LANDS: [string, number, number, number][] = [
  ['Rainforest', 26, 2600, 0.2],
  ['Savanna', 25, 700, 0.3],
  ['Desert', 24, 60, 0.3],
  ['Temperate forest', 10, 900, 0.3],
  ['Steppe', 9, 260, 0.4],
  ['Northern forest', 0, 600, 0.3],
  ['Tundra', -6, 250, 0.2],
  ['High mountains', 2, 300, 5],
  ['Ice', -18, 200, 0.5],
];

export function Legend() {
  const mode = useApp((s) => s.mode);
  const plateLines = useApp((s) => s.overlays.plateLines.on);
  return (
    <>
      <h2 className="label">Legend</h2>
      {mode === 'natural' && <LandKinds />}
      {mode === 'elevation' && <><Ramp title="Land" stops={LAND_STOPS} /><Ramp title="Sea depth" stops={SEA_STOPS} /></>}
      {mode === 'plates' && <Plates />}
      {plateLines && <Boundaries />}
    </>
  );
}

function LandKinds() {
  const estimated = useApp((s) => s.world?.steps.find((step) => step.step === 'Full Climate')?.present === false);
  const color = new Uint8Array(4);
  return (
    <section className="section">
      <h3 className="label">Land from orbit</h3>
      <ul className="swatches">
        {LANDS.map(([name, temp, rain, km]) => {
          groundColor(color, 0, temp, rain, km);
          return <li key={name}><i style={{ background: `rgb(${color[0]} ${color[1]} ${color[2]})` }} />{name}</li>;
        })}
      </ul>
      {estimated && <p className="hint">Estimated from latitude, winds and mountains. Run Full Climate in The World Crucible to use its climate instead.</p>}
    </section>
  );
}

function Ramp({ title, stops }: { title: string; stops: readonly Stop[] }) {
  return (
    <section className="section">
      <h3 className="label">{title}</h3>
      <ul className="swatches">
        {stops.map(([km, color]) => <li key={km}><i style={{ background: color }} />{formatMeters(km)}</li>)}
      </ul>
    </section>
  );
}

function Plates() {
  const world = useApp((s) => s.world)!;
  const used = [...new Set(world.plateId ?? [])].sort((a, b) => a - b);
  if (used.length === 0) return <p className="hint">This world was saved without tectonic plates.</p>;
  return (
    <section className="section">
      <h3 className="label">Plates</h3>
      <ul className="swatches two">
        {used.map((id) => <li key={id}><i style={{ background: `rgb(${areaColor(id).join(' ')})` }} />Plate {id}</li>)}
      </ul>
    </section>
  );
}

function Boundaries() {
  return (
    <section className="section">
      <h3 className="label">Plate boundaries</h3>
      <ul className="swatches lines">
        <li><i style={{ background: BOUNDARY_COLORS.colliding }} />Colliding: mountains, volcanoes, strong earthquakes</li>
        <li><i style={{ background: BOUNDARY_COLORS.spreading }} />Spreading: rifts and new sea floor</li>
        <li><i style={{ background: BOUNDARY_COLORS.sliding }} />Sliding past: earthquakes</li>
      </ul>
    </section>
  );
}
