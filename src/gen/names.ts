import type { Rng } from '../shared/rng.ts';

/** Makes new names that sound like a list of given ones, by following which letters come after which. */
export class NameMaker {
  private readonly next = new Map<string, string[]>();
  private readonly known: Set<string>;

  constructor(examples: readonly string[]) {
    this.known = new Set(examples.map((e) => e.toLowerCase()));
    for (const example of examples) {
      for (const word of example.toLowerCase().split(/[^\p{L}'’]+/u)) {
        if ([...word].length < 3) continue;
        const letters = ['^', '^', ...word, '$'];
        for (let i = 2; i < letters.length; i++) {
          const key = letters[i - 2] + letters[i - 1];
          this.next.set(key, [...(this.next.get(key) ?? []), letters[i]]);
        }
      }
    }
  }

  make(rng: Rng, min: number, max: number): string {
    let best = '';
    for (let attempt = 0; attempt < 24; attempt++) {
      let [a, b, word] = ['^', '^', ''];
      while ([...word].length <= max) {
        const options = this.next.get(a + b);
        if (!options) break;
        const letter = rng.pick(options);
        if (letter === '$') break;
        word += letter;
        [a, b] = [b, letter];
      }
      const length = [...word].length;
      if (length > max || !/[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýāēīōū]/i.test(word)) continue;
      if (length >= min && !this.known.has(word)) return capital(word);
      if (length > best.length) best = word;
    }
    return capital(best || rng.pick(['Aren', 'Ilva', 'Toren', 'Mira', 'Sela', 'Doran']));
  }
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
