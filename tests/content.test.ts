import { describe, expect, it } from 'vitest';
import { designFlag, flownFlag, FLAG_HEIGHT, FLAG_WIDTH } from '../src/content/flags.ts';
import { FAMILIES, familyOf, formalName } from '../src/content/governments.ts';
import type { Rgb } from '../src/mapbuild/nationColors.ts';
import { matches, matchRank, plainText } from '../src/shared/text.ts';

const GOVERNMENTS = ['republic', 'kingdom', 'empire', 'duchy', 'principality', 'federation', 'sultanate', 'khanate', 'confederation'];
const RED: Rgb = [200, 60, 50];

describe('flags', () => {
  const names = Array.from({ length: 150 }, (_, i) => `Nation ${i}`);

  it('always look the same for the same nation', () => {
    for (const g of GOVERNMENTS) expect(designFlag('Ciaro', RED, g)).toEqual(designFlag('Ciaro', RED, g));
  });

  it('differ between nations', () => {
    const flags = new Set(names.map((n, i) => JSON.stringify(designFlag(n, [(i * 7) % 256, (i * 31) % 256, (i * 57) % 256], GOVERNMENTS[i % 9]))));
    expect(flags.size).toBe(names.length);
  });

  it('are made of drawable shapes that start with the whole field', () => {
    names.forEach((n, i) => {
      const shapes = designFlag(n, RED, GOVERNMENTS[i % 9]);
      expect(shapes.length).toBeGreaterThan(0);
      for (const { d, fill } of shapes) {
        expect(d).toMatch(/^M[-\d.\sMLHVCSQTAZmlhvcsqtaz,]+$/);
        expect(d).not.toMatch(/NaN|undefined/);
        expect(fill).toMatch(/^#[0-9a-f]{6}$/i);
      }
    });
    expect(FLAG_WIDTH / FLAG_HEIGHT).toBe(1.5);
  });

  it('show who a subject belongs to, in the corner or all around', () => {
    const lord = { name: 'Yabais', color: RED, government: 'empire' };
    const theirs = designFlag(lord.name, lord.color, lord.government);
    const ways = new Set<string>();
    names.forEach((name, i) => {
      const nation = { name, color: RED, government: GOVERNMENTS[i % 9] };
      const own = designFlag(name, RED, nation.government);
      expect(flownFlag(nation)).toEqual(own);
      const flown = flownFlag(nation, lord);
      const small = flown.filter((s) => s.at);
      const whole = flown.slice(0, flown.length - small.length - 1);
      const corner = small[0].at![0] === 0;
      expect(whole).toEqual(corner ? own : theirs);
      expect(small.map(({ at: _, ...s }) => s)).toEqual(corner ? theirs : own);
      ways.add(corner ? 'corner' : 'middle');
    });
    expect(ways.size).toBe(2);
  });
});

describe('governments', () => {
  it('belong to a family, also those from newer versions of TWC', () => {
    for (const g of GOVERNMENTS) expect(FAMILIES).toHaveProperty(familyOf(g));
    expect(familyOf('empire')).toBe('crown');
    expect(familyOf('something new')).toBe('republic');
  });

  it('give nations a formal name', () => {
    expect(formalName('Ciaro', 'kingdom')).toBe('Kingdom of Ciaro');
    expect(formalName('Ciaro', 'republic')).toMatch(/^(Republic of Ciaro|Ciaro Republic)$/);
    expect(formalName('Kingdom of Ciaro', 'kingdom')).toBe('Kingdom of Ciaro');
    expect(formalName('Ciaro', 'something new')).toBe('Ciaro');
  });
});

describe('search', () => {
  it('ignores accents and capitals', () => {
    expect(plainText('  Çağa Örn ')).toBe('caga orn');
    expect(matches('Çağa', 'AGA')).toBe(true);
    expect(matches('Çağa', 'agb')).toBe(false);
  });

  it('puts the best match first', () => {
    expect(['Ciaro', 'Ciaro Bay', 'New Ciaro', 'Unciarol', 'Spuis'].map((n) => matchRank(n, 'ciaro'))).toEqual([0, 1, 2, 3, -1]);
  });
});
