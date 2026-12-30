import { GRIEVANCES } from '../../sim/systems/loyalty.ts';
import { showState } from '../../app/actions.ts';
import { TERRAIN_COLORS } from '../../app/mapModes.ts';
import { useApp } from '../../app/store.ts';
import { stateNeighbors } from '../../app/worldFacts.ts';
import { RESOURCES } from '../../mapbuild/economy.ts';
import type { GameWorld } from '../../mapbuild/gameWorld.ts';
import { TERRAINS } from '../../mapbuild/provinces.ts';
import { Flag } from '../Flag.tsx';
import { capitalize, formatArea, formatNumber, formatPeople } from '../format.ts';
import { Icon } from '../icons.tsx';
import { NONE } from '../../mapbuild/grid.ts';
import { BUILDINGS, Cities, Group, Materials, Meter, NationLink, type Part, SplitBar, Stat } from './parts.tsx';

const MOST_CITIES = 8;
const BEST_INFRASTRUCTURE = 5;

export function StatePanel() {
  const game = useApp((s) => s.game);
  const economy = useApp((s) => s.economy);
  const { state: s, nation } = useApp((s) => s.selection);
  const state = game?.states[s];
  if (!game || !economy || !state) return <p className="hint">Click a state on the map to see who lives there and what it makes.</p>;

  const owner = game.nations[nation];
  const people = economy.population[s];
  const built = BUILDINGS.map((b) => economy[b.id][s]);
  const used = built.reduce((a, b) => a + b, 0);
  const room = Math.max(economy.slots[s], used);
  const coast = state.provinces.some((p) => game.provinces.coastal[p] === 1);
  return (
    <>
      <header className="title">
        {owner && <Flag nation={owner} width={48} />}
        <div>
          <h2>{state.name}</h2>
          <p>{owner ? <>{capitalize(state.kind)} of <NationLink nation={nation} flag={false} /></> : 'Wild land that nobody owns'}</p>
        </div>
      </header>
      <div className="stats">
        <Stat label="People" value={formatPeople(people)} />
        <Stat label="People per km²" value={(people / Math.max(1, state.areaKm2)).toFixed(1)} />
        <Stat label="Area" value={formatArea(state.areaKm2)} />
        <Stat label="Wealth" value={`${Math.round(state.wealth)} of 100`} />
      </div>

      <Loyalty state={s} />
      <Group title="Industry" note={room > 0 ? `${used} of ${room} sites used` : 'No room for factories'}>
        {room > 0 && (
          <ul className="sites">
            {BUILDINGS.flatMap((b, i) => Array.from({ length: built[i] }, (_, k) => (
              <li key={b.id + k} title={b.name} style={{ color: b.color }}><Icon name={b.id} size={15} /></li>
            )))}
            {Array.from({ length: room - used }, (_, k) => <li key={k} className="free" title="Free building site" />)}
          </ul>
        )}
        <div className="meter-row">
          <Icon name="road" size={15} /><span>Infrastructure</span>
          <span className="pips" role="img" aria-label={`${economy.infrastructure[s]} of ${BEST_INFRASTRUCTURE}`}>
            {Array.from({ length: BEST_INFRASTRUCTURE }, (_, i) => <i key={i} className={i < economy.infrastructure[s] ? 'on' : ''} />)}
          </span>
          <b>{economy.infrastructure[s]}</b>
        </div>
      </Group>

      <Group title="Raw materials"><Materials amounts={economy.resources.subarray(s * RESOURCES.length, (s + 1) * RESOURCES.length)} /></Group>
      {state.cities.length > 0 && (
        <Group title="Cities" note={state.cities.length > MOST_CITIES ? `largest ${MOST_CITIES} of ${state.cities.length}` : undefined}>
          <Cities cities={[...state.cities].sort((a, b) => economy.cityPopulation[b] - economy.cityPopulation[a]).slice(0, MOST_CITIES)} />
        </Group>
      )}
      <Group title="Terrain" note={`${state.provinces.length} ${state.provinces.length === 1 ? 'province' : 'provinces'}${coast ? ', on the coast' : ''}`}>
        <TerrainShares game={game} state={s} />
      </Group>
      <Group title="Neighbours"><Neighbors game={game} state={s} /></Group>
    </>
  );
}

/** Who holds the state, whom its people feel part of, and how content they are. */
function Loyalty({ state: s }: { state: number }) {
  const live = useApp((s) => s.live);
  const game = useApp((s) => s.game!);
  const controller = useApp((s) => s.controller);
  if (!live || live.owner[s] === NONE) return null;
  const { provinces } = game.states[s];
  const held = new Map<number, number>();
  if (controller) for (const p of provinces) if (controller[p] !== live.owner[s]) held.set(controller[p], (held.get(controller[p]) ?? 0) + 1);
  const occupiers = [...held].sort((a, b) => b[1] - a[1]);
  const home = live.home[s];
  const grievances = GRIEVANCES.filter((_, i) => live.grievances[s] & (1 << i));
  return (
    <Group title="People">
      {occupiers.map(([n, count]) => (
        <p key={n} className="plot"><Icon name="war" size={14} /><span>{count === provinces.length ? 'Occupied by ' : `${count} of ${provinces.length} provinces occupied by `}<NationLink nation={n} flag={false} /></span></p>
      ))}
      {home !== live.owner[s] && home !== NONE && <p className="plot"><Icon name="rebellion" size={14} /><span>Its people feel part of {game.nations[home].states.length > 0 ? <NationLink nation={home} flag={false} /> : game.nations[home].name}</span></p>}
      <Meter label="Loyalty" value={live.loyalty[s]} color="#56c271" title="How content the people are with who rules them. Little of it leads to risings." />
      {grievances.length > 0 && <p>Unhappy about: {grievances.join(', ')}</p>}
      {live.damage[s] >= 0.01 && <Meter label="War damage" value={live.damage[s]} color="#e0604f" title="Part of the factories and roads that lies in ruins" />}
    </Group>
  );
}

function TerrainShares({ game, state }: { game: GameWorld; state: number }) {
  const { terrain, areaKm2 } = game.provinces;
  const shares = new Map<number, number>();
  for (const p of game.states[state].provinces) shares.set(terrain[p], (shares.get(terrain[p]) ?? 0) + areaKm2[p]);
  const parts = [...shares].sort((a, b) => b[1] - a[1]).map(([t, value]): Part => ({ name: capitalize(TERRAINS[t]), value, color: TERRAIN_COLORS[TERRAINS[t]] }));
  const total = game.states[state].areaKm2;
  return (
    <>
      <SplitBar label="Terrain in km²" parts={parts} />
      <ul className="shares">
        {parts.map((p) => <li key={p.name}><i style={{ background: p.color }} />{p.name}<b>{formatNumber((100 * p.value) / total)}%</b></li>)}
      </ul>
    </>
  );
}

function Neighbors({ game, state }: { game: GameWorld; state: number }) {
  const near = stateNeighbors(game, state);
  if (near.length === 0) return <p className="hint">Water on every side.</p>;
  return (
    <ul className="chips">
      {near.map((n) => {
        const { name, nation } = game.states[n];
        return (
          <li key={n}>
            <button type="button" onClick={() => showState(n)} title={game.nations[nation]?.name ?? 'Unclaimed'}>
              {game.nations[nation] && nation !== game.states[state].nation && <Flag nation={game.nations[nation]} width={18} />}
              {name}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
