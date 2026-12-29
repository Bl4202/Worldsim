import { describe, expect, it } from 'vitest';
import type { GameWorld } from '../src/mapbuild/gameWorld.ts';
import type { GlyphAtlas } from '../src/render/glyphAtlas.ts';
import { MapNames } from '../src/render/mapNames.ts';

// Wide letters, so that the nation's name has to be written smaller than its room allows.
const atlas = {
  width: (_: string, text: string) => text.length * 0.8,
  glyph: () => ({ u: 0, v: 0, advance: 0.8 }),
  kerning: () => 0,
} as unknown as GlyphAtlas;
const room = (size: number, length: number) => ({ lon: 0, lat: 0, angle: 0, bend: 0, size, length });

describe('the names of nations and states', () => {
  const names = new MapNames(atlas, {});
  names.setWorld({
    places: [],
    nations: [{ name: 'Wide', states: [0], label: room(0.04, 0.08) }],
    states: [{ name: 'Narrower', nation: 0, label: room(0.01, 0.07) }],
  } as unknown as GameWorld);
  const lettersAt = (pxPerRad: number) => {
    let letters = 0;
    names.eachLetter(pxPerRad, () => letters++);
    return letters;
  };

  it('never show a nation and its states together', () => {
    const seen = new Set<number>();
    for (let zoom = 1000; zoom <= 4000; zoom += 10) seen.add(lettersAt(zoom));
    // Four letters are the nation, eight its state. Twelve would be both at once, none neither.
    expect([...seen].sort((a, b) => a - b)).toEqual([4, 8]);
  });
});
