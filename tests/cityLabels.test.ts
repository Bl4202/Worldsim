import { describe, expect, it } from 'vitest';
import { type Box, nameSpot } from '../src/render/cityLabels.ts';

describe('the name of a city', () => {
  // A city in the middle of the screen with a mark of 12 pixels, and a name of 60 by 12 pixels.
  const spot = (cities: Box[], names: Box[]) => nameSpot(500, 400, 12, 60, 12, cities, names);
  const east: Box = [520, 394, 560, 406];
  const west: Box = [440, 394, 480, 406];
  const south: Box = [470, 412, 530, 430];
  const north: Box = [470, 370, 530, 388];

  it('stands right of its mark when nothing is in the way', () => {
    expect(spot([], [])).toEqual([508, 400]);
  });

  it('moves left, then below, then above, to keep off the names of nations and states', () => {
    expect(spot([], [east])).toEqual([432, 400]);
    expect(spot([], [east, west])).toEqual([470, 415.4]);
    expect(spot([], [east, west, south])).toEqual([470, 384.6]);
    expect(spot([], [east, west, south, north])).toBeNull();
  });

  it('takes a corner when all four sides are written on', () => {
    const southEast: Box = [505, 412, 560, 430];
    expect(spot([], [east, west, southEast, north])).toEqual([440, 415.4]);
  });

  it('is left out, and not moved, when another city has its place', () => {
    expect(spot([east], [])).toBeNull();
  });

  it('does not move onto another city', () => {
    expect(spot([west], [east])).toEqual([470, 415.4]);
  });
});
