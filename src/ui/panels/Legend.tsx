import type { ReactNode } from 'react';
import { allianceColor, CHOSEN_NATION, INDEPENDENT, isScale, RELATIONS, SCALES, type ScaleId, TERRAIN_COLORS } from '../../app/mapModes.ts';
import { useApp } from '../../app/store.ts';
import { FAMILIES, familyOf } from '../../content/governments.ts';
import { IDEOLOGY_INFO } from '../../content/ideologies.ts';
import { groundColor } from '../../mapbuild/groundColor.ts';
import { TERRAINS } from '../../mapbuild/provinces.ts';
import { areaColor, BOUNDARY_COLORS, LAND_STOPS, SEA_STOPS, type Stop } from '../../render/palette.ts';
import { capitalize, formatMeters, formatNumber } from '../format.ts';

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
  const hasNations = useApp((s) => !!s.game);
  return (
    <>
      <h2 className="label">Legend</h2>
      {mode === 'political' && <p className="hint">Every nation has its own colour. It is strongest along the border.</p>}
      {mode === 'states' && <p className="hint">Lighter and darker shades of a nation's colour show its states.</p>}
      {isScale(mode) && <Amounts id={mode} />}
      {mode === 'government' && <Governments />}
      {mode === 'ideology' && <Camps />}
      {mode === 'alliances' && <Alliances />}
      {mode === 'relations' && <Relations />}
      {mode === 'terrain' && <Terrains />}
      {mode === 'natural' && <LandKinds />}
      {mode === 'elevation' && <><Ramp title="Land" stops={LAND_STOPS} /><Ramp title="Sea depth" stops={SEA_STOPS} /></>}
      {mode === 'plates' && <Plates />}
      {plateLines && <Boundaries />}
      {hasNations && <Signs />}
    </>
  );
}

function Swatches({ title, children }: { title: string; children: ReactNode }) {
  return <section className="section"><h3 className="label">{title}</h3><ul className="swatches">{children}</ul></section>;
}

function Amounts({ id }: { id: ScaleId }) {
  const resource = useApp((s) => s.resource);
  const { title, limits, colors, none } = SCALES[id];
  return (
    <Swatches title={id === 'resources' ? `${capitalize(resource)} mined per state` : title}>
      {limits.map((from, i) => {
        const next = limits[i + 1];
        const to = id === 'industry' || id === 'resources' ? next - 1 : next;
        return <li key={from}><i style={{ background: colors[i] }} />{next === undefined ? `${from} and more` : to === from ? from : `${from} to ${to}`}</li>;
      })}
      {limits[0] > 0 && <li><i className="blank" />{none}</li>}
    </Swatches>
  );
}

function Governments() {
  const nations = useApp((s) => s.game!.nations);
  return (
    <Swatches title="Governments">
      {Object.entries(FAMILIES).map(([id, f]) => (
        <li key={id}><i style={{ background: f.color }} />{f.name}<b>{nations.filter((n) => familyOf(n.government) === id).length}</b></li>
      ))}
    </Swatches>
  );
}

function Camps() {
  const nations = useApp((s) => s.live?.nations);
  return (
    <Swatches title="Camps in power">
      {IDEOLOGY_INFO.map((camp, i) => <li key={camp.name}><i style={{ background: camp.color }} />{camp.name}<b>{nations?.filter((n) => n.alive && n.ideology === i).length}</b></li>)}
    </Swatches>
  );
}

function Alliances() {
  const live = useApp((s) => s.live);
  const free = live?.nations.filter((n) => n.alive && n.faction < 0).length;
  return (
    <Swatches title="Alliances and their members">
      {live?.factions.map((f) => <li key={f.id}><i style={{ background: allianceColor(f.color) }} />{f.name}<b>{f.members.length}</b></li>)}
      <li><i style={{ background: INDEPENDENT }} />In no alliance<b>{free}</b></li>
    </Swatches>
  );
}

function Relations() {
  const chosen = useApp((s) => s.game!.nations[s.selection.nation]);
  if (!chosen) return <p className="hint">Click a nation to see what it thinks of all others.</p>;
  return (
    <Swatches title={`What ${chosen.name} thinks of others`}>
      <li><i style={{ background: CHOSEN_NATION }} />{chosen.name}</li>
      {RELATIONS.colors.map((c, i) => <li key={c}><i style={{ background: c }} />{RELATIONS.names[i]}</li>).reverse()}
    </Swatches>
  );
}

function Terrains() {
  const { land, terrain, areaKm2 } = useApp((s) => s.game!.provinces);
  const share = TERRAINS.map(() => 0);
  let total = 0;
  for (let p = 0; p < land; p++) {
    share[terrain[p]] += areaKm2[p];
    total += areaKm2[p];
  }
  return (
    <Swatches title="Terrain, share of the land">
      {TERRAINS.map((t, i) => share[i] > 0 && <li key={t}><i style={{ background: TERRAIN_COLORS[t] }} />{capitalize(t)}<b>{formatNumber((100 * share[i]) / total) === '0' ? '<1' : formatNumber((100 * share[i]) / total)}%</b></li>)}
    </Swatches>
  );
}

/** Borders and city marks, drawn the way the map draws them. */
function Signs() {
  return (
    <section className="section">
      <h3 className="label">Signs on the map</h3>
      <ul className="swatches signs">
        <li><svg viewBox="0 0 26 14"><path d="M0 7h26" strokeWidth="2.6" /></svg>Border of a nation</li>
        <li><svg viewBox="0 0 26 14"><path d="M0 7h26" strokeWidth="1.3" opacity="0.75" /></svg>Border of a state</li>
        <li><svg viewBox="0 0 26 14"><path d="M0 7h26" strokeWidth="0.8" opacity="0.5" /></svg>Border of a province or sea zone, close up</li>
        <li><svg viewBox="0 0 26 14"><path className="capital" d="m13 1.4 1.7 3.7 4 .4-3 2.7.9 4L13 10.2l-3.6 2 .9-4-3-2.7 4-.4z" /></svg>Capital</li>
        <li><svg viewBox="0 0 26 14"><circle cx="13" cy="7" r="4.6" /></svg>Large city</li>
        <li><svg viewBox="0 0 26 14"><circle cx="13" cy="7" r="3.2" /></svg>Town</li>
        <li><svg viewBox="0 0 26 14"><circle cx="13" cy="7" r="2.2" /></svg>Village</li>
        <li><i className="striped" />Conquered land: the holder's colour, striped with the owner's</li>
      </ul>
      <h3 className="label">Armies</h3>
      <ul className="swatches armies-key">
        <li><svg viewBox="0 0 40 22"><rect className="plate" width="40" height="22" rx="3" /><path fill="#8f1f2b" d="M3 3h16v11H3z" /><text x="23" y="13">12</text><path stroke="#63c977" d="M3 17h34" /><path stroke="#eda63a" d="M3 19.7h24" /></svg>
          Divisions of one nation. Green: how long they can fight on. Orange: men and arms they still have.</li>
        <li><svg viewBox="0 0 40 22"><circle className="plate" cx="20" cy="11" r="10.5" /><path className="ring" stroke="#5b9bea" d="M20 3a8 8 0 1 1-7.6 10.5" /><path className="ring" stroke="#d9534a" d="M12.4 13.5A8 8 0 0 1 20 3" /><text x="14.5" y="14.5">70</text></svg>
          Battle. The ring shows each side’s chance, and the number that of the attacker, in percent.</li>
      </ul>
    </section>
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
