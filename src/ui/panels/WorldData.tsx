import type { ReactNode } from 'react';
import { getApp, type Place, setApp, useApp } from '../../app/store.ts';
import type { TerrainMap } from '../../mapbuild/buildTerrain.ts';
import { plateDrift } from '../../mapbuild/plates.ts';
import { formatHour } from '../../shared/calendar.ts';
import { columnOfLon, DEG, lonLatToVec, rowOfLat } from '../../shared/geo.ts';
import { compass, formatLat, formatLon, formatMeters, formatNumber } from '../format.ts';
import { Icon } from '../icons.tsx';

/** Plain names for TWC's 33 climate classes, in its order. */
const CLIMATES = [
  'Rainforest', 'Monsoon', 'Savanna', 'Savanna', 'Hot desert', 'Cold desert', 'Hot steppe', 'Cold steppe',
  'Humid subtropical', 'Oceanic', 'Cool oceanic', 'Hot Mediterranean', 'Mediterranean', 'Cool Mediterranean',
  'Humid, dry winter', 'Highland', 'Cool highland',
  ...['', ', dry winter', ', dry summer'].flatMap((dry) => ['Hot-summer continental', 'Continental', 'Subarctic', 'Severe subarctic'].map((c) => c + dry)),
  'Tundra', 'Ice cap', 'Sea', 'Sea ice',
];

export function WorldData({ world }: { world: TerrainMap }) {
  const pin = useApp((s) => s.pin);
  const hover = useApp((s) => s.hover);
  const pinName = useApp((s) => s.pinName);
  const day = useApp((s) => s.day);
  const calendar = useApp((s) => s.calendar)!;

  const cells = (read: (place: Place) => ReactNode) => (
    <><dd>{pin ? read(pin) : '–'}</dd><dd className="dim">{hover ? read(hover) : '–'}</dd></>
  );
  const sun = (place: Place) => sunHeight(place, calendar.sunLongitude(day), calendar.sunLatitude(day));

  return (
    <>
      <h2 className="label">World data</h2>
      <p className="hint">Click the map to place the pin. The hover column follows the pointer.</p>
      <div className="pin-box">
        <input type="text" placeholder="Pin name (optional)" value={pinName} maxLength={40} aria-label="Pin name"
          onChange={(e) => setApp({ pinName: e.target.value })} />
        <button type="button" className="btn" disabled={!pin} onClick={() => pin && getApp().map?.flyTo(...pin)}>Fly to</button>
        <button type="button" className="btn" disabled={!pin} onClick={() => setApp({ pin: null, pinName: '' })}>Clear</button>
      </div>

      <dl className="data">
        <dt />
        <dd className="head pin-color"><Icon name="pin" size={12} /> Pin</dd>
        <dd className="head hover-color"><Icon name="cursor" size={12} /> Hover</dd>
        <dt>Latitude</dt>{cells((p) => formatLat(p[1]))}
        <dt>Longitude</dt>{cells((p) => formatLon(p[0]))}

        <h3 className="label">Relief</h3>
        <dt>Surface</dt>{cells((p) => (heightAt(world, p) > 0 ? 'Land' : 'Sea'))}
        <dt>Height</dt>{cells((p) => formatMeters(heightAt(world, p)))}

        {world.tempC && world.rainMm && (
          <>
            <h3 className="label">Climate</h3>
            <dt>Warmth</dt>{cells((p) => `${world.tempC![cellAt(world, p)].toFixed(1).replace('-', '−')} °C`)}
            <dt>Yearly rain</dt>{cells((p) => `${formatNumber(world.rainMm![cellAt(world, p)])} mm`)}
            {world.climate && <><dt>Type</dt>{cells((p) => CLIMATES[world.climate![cellAt(world, p)]] ?? '–')}</>}
          </>
        )}

        {world.plateId && (
          <>
            <h3 className="label">Tectonics</h3>
            <dt>Plate</dt>{cells((p) => `Plate ${world.plateId![cellAt(world, p)]}`)}
            <dt>Moves</dt>{cells((p) => plateMotion(world, p))}
          </>
        )}

        <h3 className="label">Sun and time</h3>
        <dt>Season</dt>{cells((p) => calendar.seasonName(day, p[1] >= 0))}
        <dt>Solar time</dt>{cells((p) => {
          const hour = calendar.date(day).hour + (p[0] / 360) * calendar.dayHours;
          return formatHour(((hour % calendar.dayHours) + calendar.dayHours) % calendar.dayHours);
        })}
        <dt>Daylight</dt>{cells((p) => `${calendar.dayLength(day, p[1]).toFixed(1)} h`)}
        <dt>Sun</dt>{cells((p) => (sun(p) > 0 ? `${sun(p).toFixed(0)}° high` : 'Below horizon'))}
      </dl>
    </>
  );
}

const cellAt = (world: TerrainMap, [lon, lat]: Place) => rowOfLat(lat, world.height) * world.width + columnOfLon(lon, world.width);
const heightAt = (world: TerrainMap, place: Place) => world.heightKm[cellAt(world, place)];

function sunHeight([lon, lat]: Place, sunLon: number, sunLat: number): number {
  const [a, b, c] = lonLatToVec(lon, lat);
  const [x, y, z] = lonLatToVec(sunLon, sunLat);
  return Math.asin(Math.max(-1, Math.min(1, a * x + b * y + c * z))) / DEG;
}

function plateMotion(world: TerrainMap, place: Place): string {
  const plate = world.plates[world.plateId![cellAt(world, place)]];
  if (!plate) return '–';
  const { east, north } = plateDrift(plate, ...place, lonLatToVec(...place));
  return compass(east, north);
}
