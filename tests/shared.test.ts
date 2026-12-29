import { describe, expect, it } from 'vitest';
import type { Plate } from '../src/import/worldData.ts';
import { boundaryKind, plateDrift } from '../src/mapbuild/plates.ts';
import { FLAT, MapView, type ProjectionId } from '../src/render/mapView.ts';
import { colorAt, LAND_STOPS, rampPosition } from '../src/render/palette.ts';
import { Calendar, formatHour } from '../src/shared/calendar.ts';
import { angleBetween, columnOfLon, latOfRow, lonLatToVec, lonOfColumn, rowAreasKm2, rowOfLat, vecToLonLat } from '../src/shared/geo.ts';
import { fbm3, noise3 } from '../src/shared/noise.ts';
import { Rng } from '../src/shared/rng.ts';

describe('geometry', () => {
  it('turns places into directions and back', () => {
    for (const lon of [-179.5, -90, -1, 0, 45, 120, 179.5]) {
      for (const lat of [-89, -45, 0, 30, 89]) {
        const [a, b] = vecToLonLat(...lonLatToVec(lon, lat));
        expect(a).toBeCloseTo(lon, 6);
        expect(b).toBeCloseTo(lat, 6);
      }
    }
  });

  it('uses the same directions as TWC', () => {
    const near = (v: number[], w: number[]) => v.forEach((c, i) => expect(c).toBeCloseTo(w[i], 9));
    near(lonLatToVec(0, 90), [0, 1, 0]);
    near(lonLatToVec(0, 0), [1, 0, 0]);
    near(lonLatToVec(90, 0), [0, 0, -1]);
  });

  it('finds the cell of a place', () => {
    for (const x of [0, 1, 2047, 4095]) expect(columnOfLon(lonOfColumn(x, 4096), 4096)).toBe(x);
    for (const y of [0, 1, 1023, 2047]) expect(rowOfLat(latOfRow(y, 2048), 2048)).toBe(y);
    expect(columnOfLon(180, 4096)).toBe(0);
  });

  it('adds cell areas up to the whole planet', () => {
    const total = rowAreasKm2(4096, 2048, 6371).reduce((s, a) => s + a, 0) * 4096;
    expect(total / (4 * Math.PI * 6371 ** 2)).toBeCloseTo(1, 5);
  });

  it('measures distances', () => {
    expect(angleBetween(0, 0, 90, 0) * 6371).toBeCloseTo(10007.5, 0);
    expect(angleBetween(10, 90, -50, -90)).toBeCloseTo(Math.PI, 6);
  });
});

describe('map view', () => {
  const projections: ProjectionId[] = ['globe', 'miller', 'equirectangular', 'equal-area'];

  it.each(projections)('%s: the place under a pixel is drawn at that pixel', (projection) => {
    const view = new MapView(6371);
    Object.assign(view, { projection, lon: 170, lat: 35, width: 1200, height: 700, kmPerPx: 5 });
    view.clamp();
    for (const [x, y] of [[600, 350], [10, 20], [1190, 690], [300, 500]]) {
      const place = view.unproject(x, y)!;
      const back = view.project(...place);
      expect(back.x).toBeCloseTo(x, 4);
      expect(back.y).toBeCloseTo(y, 4);
      expect(back.visible).toBe(true);
    }
  });

  it('shows the whole globe with a margin, and sky beside it', () => {
    const view = new MapView(6371);
    Object.assign(view, { width: 1200, height: 700 });
    view.kmPerPx = view.wholeWorldKmPerPx;
    expect(view.unproject(600, 45)).not.toBeNull();
    expect(view.unproject(600, 38)).toBeNull();
    expect(view.project(180, 0).visible).toBe(false);
  });

  it('keeps a grabbed place under the pointer', () => {
    const view = new MapView(6371);
    Object.assign(view, { width: 1200, height: 700, lon: 20, lat: 10, kmPerPx: 8 });
    const grabbed = view.unproject(500, 300)!;
    view.moveTo(grabbed, 640, 380);
    const now = view.unproject(640, 380)!;
    expect(now[0]).toBeCloseTo(grabbed[0], 2);
    expect(now[1]).toBeCloseTo(grabbed[1], 2);
  });

  it('never leaves a flat map', () => {
    for (const projection of ['miller', 'equirectangular', 'equal-area'] as const) {
      const view = new MapView(6371);
      Object.assign(view, { projection, width: 1200, height: 500, lat: 89, kmPerPx: 1e6 });
      view.clamp();
      expect(view.kmPerPx * 1200).toBeCloseTo(2 * Math.PI * 6371 * FLAT[projection].kx, 3);
      expect(view.unproject(600, 1)).not.toBeNull();
    }
  });

  it('inverts every flat projection', () => {
    for (const p of Object.values(FLAT)) {
      for (const lat of [-1.5, -0.7, 0, 0.3, 1.2]) expect(p.latOf(p.yOf(lat))).toBeCloseTo(lat, 9);
    }
  });
});

describe('tectonic plates', () => {
  // Two plates that meet at longitude 0 on the equator: one centred to the west, one to the east.
  const plate = (lon: number, spin: number): Plate => ({ motion: [0, spin, 0], center: lonLatToVec(lon, 0) });
  const meeting = lonLatToVec(0, 0);

  it('moves plates the right way', () => {
    // Turning around the north pole carries everything east, as the Earth's own spin does.
    const drift = plateDrift(plate(-30, 1), 0, 0, meeting);
    expect(drift.east).toBeCloseTo(1, 9);
    expect(drift.north).toBeCloseTo(0, 9);
  });

  it('tells colliding, spreading and sliding boundaries apart', () => {
    expect(boundaryKind(plate(-30, 0.5), plate(30, -0.5), meeting)).toBe('colliding');
    expect(boundaryKind(plate(-30, -0.5), plate(30, 0.5), meeting)).toBe('spreading');
    expect(boundaryKind(plate(-30, 0.4), plate(30, 0.4), meeting)).toBe('sliding');
    // The order of the plates does not matter.
    expect(boundaryKind(plate(30, -0.5), plate(-30, 0.5), meeting)).toBe('colliding');
  });
});

describe('calendar', () => {
  const months = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31].map((days, i) => ({ name: `M${i + 1}`, days }));
  const calendar = new Calendar(
    { yearLength: 365, months, weekEnabled: true, weekDays: [], epoch: { year: 1, dayOfYear: 0, hour: 0 }, equinoxDay: 79 }, 24, 23.5);

  it('finds dates', () => {
    expect(calendar.format(calendar.dayOf(1936, 0))).toBe('1 M1, Year 1936');
    expect(calendar.format(calendar.dayOf(1936, 59, 13.5), true)).toBe('1 M3, Year 1936, 13:30');
    expect(calendar.format(calendar.dayOf(1936, 364))).toBe('31 M12, Year 1936');
    expect(formatHour(23.999)).toBe('23:59');
  });

  it('moves the sun with the seasons', () => {
    expect(calendar.sunLatitude(calendar.dayOf(5, 79))).toBeCloseTo(0, 5);
    expect(calendar.sunLatitude(calendar.dayOf(5, 79) + 365 / 4)).toBeCloseTo(23.5, 1);
    expect(calendar.seasonName(calendar.dayOf(5, 80), true)).toBe('Spring');
    expect(calendar.seasonName(calendar.dayOf(5, 80), false)).toBe('Autumn');
    expect(calendar.sunLongitude(calendar.dayOf(5, 0, 12))).toBeCloseTo(0, 6);
    expect(calendar.sunLongitude(calendar.dayOf(5, 0, 18))).toBeCloseTo(-90, 6);
    expect(calendar.dayLength(calendar.dayOf(5, 79), 50)).toBeCloseTo(12, 1);
    expect(calendar.dayLength(calendar.dayOf(5, 170), 80)).toBe(24);
  });
});

describe('random numbers and noise', () => {
  it('repeats for the same seed and differs for another', () => {
    const take = (seed: string) => Array.from({ length: 5 }, ((r) => () => r.next())(new Rng(seed)));
    expect(take('a')).toEqual(take('a'));
    expect(take('a')).not.toEqual(take('b'));
  });

  it('continues after saving', () => {
    const rng = new Rng(7);
    rng.next();
    const copy = Rng.restore(rng.save());
    expect(copy.next()).toBe(rng.next());
  });

  it('is evenly spread', () => {
    const rng = new Rng(1);
    let sum = 0;
    for (let i = 0; i < 20_000; i++) sum += rng.float();
    expect(sum / 20_000).toBeCloseTo(0.5, 1);
  });

  it('gives smooth noise between -1 and 1', () => {
    for (let i = 0; i < 500; i++) {
      const x = i * 0.137;
      expect(Math.abs(fbm3(x, 1, 2, 4, 3))).toBeLessThanOrEqual(1);
      expect(Math.abs(noise3(x, 1, 2, 3) - noise3(x + 0.001, 1, 2, 3))).toBeLessThan(0.01);
    }
  });
});

describe('height colours', () => {
  it('puts the sea in the lower half and land in the upper half', () => {
    expect(rampPosition(-11)).toBe(0);
    expect(rampPosition(-0.0001)).toBeLessThan(0.5);
    expect(rampPosition(0.0001)).toBeGreaterThan(0.5);
    expect(rampPosition(9)).toBe(1);
    expect(colorAt(LAND_STOPS, 0)).toEqual([0x5f, 0x8f, 0x5a]);
    expect(colorAt(LAND_STOPS, 99)).toEqual([255, 255, 255]);
  });
});
