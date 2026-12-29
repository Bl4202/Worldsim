import { TRAIT_IDS } from '../content/leaders.ts';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import type { Rng } from '../shared/rng.ts';
import type { Leader } from '../sim/world.ts';
import { NameMaker } from './names.ts';

/** Makes people's names out of the names of a nation's own places. */
export class People {
  private readonly makers = new Map<number, NameMaker>();
  private readonly world: Pick<GameWorld, 'nations' | 'states' | 'cities'>;

  constructor(world: Pick<GameWorld, 'nations' | 'states' | 'cities'>) {
    this.world = world;
  }

  /** `home` is a state where people speak the right language: that of the nation it belonged to when the game began. */
  name(rng: Rng, home: number): string {
    const { nations, states, cities } = this.world;
    const nation = states[home]?.nation ?? -1;
    let maker = this.makers.get(nation);
    if (!maker) {
      const own = nations[nation]?.states ?? (states[home] ? [home] : []);
      const examples = [nations[nation]?.name ?? '', ...own.flatMap((s) => [states[s].name, ...states[s].cities.map((c) => cities[c].name)])];
      this.makers.set(nation, (maker = new NameMaker(examples)));
    }
    return `${maker.make(rng, 3, 6)} ${maker.make(rng, 5, 9)}`;
  }

  /** Someone to lead a nation. Heirs keep the name of their family. */
  leader(rng: Rng, home: number, day: number, yearLength: number, family?: string): Leader {
    const traits = [rng.pick(TRAIT_IDS)];
    if (rng.chance(0.4)) {
      const second = rng.pick(TRAIT_IDS);
      const clash = second === traits[0] || (second === 'dove' && traits[0] === 'warmonger') || (second === 'warmonger' && traits[0] === 'dove');
      if (!clash) traits.push(second);
    }
    const name = this.name(rng, home);
    return {
      name: family ? `${name.split(' ')[0]} ${family}` : name, woman: rng.chance(0.4), traits, since: day,
      born: day - Math.round((family ? rng.range(20, 45) : rng.range(38, 64)) * yearLength),
    };
  }
}
