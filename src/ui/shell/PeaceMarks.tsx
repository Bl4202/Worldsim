import { useApp } from '../../app/store.ts';
import { Flag } from '../Flag.tsx';

/**
 * The peace conference on the map: a dot on all land that can still be taken, and on every state that has been
 * asked for, the flag of who asked. The latest demand is ringed.
 */
export function PeaceMarks() {
  const id = useApp((s) => s.peace?.war);
  const conference = useApp((s) => s.live?.conferences.find((c) => c.war.id === id));
  const past = useApp((s) => s.pastWars.findLast((w) => w.id === id));
  const map = useApp((s) => s.map);
  const game = useApp((s) => s.game);
  const owner = useApp((s) => s.live?.owner);
  // Draws again when the view moves.
  useApp((s) => s.view.version);
  const demands = conference?.demands ?? past?.demands;
  if (id === undefined || !map || !game || !demands) return null;

  const taken = new Map<number, number>();
  for (const d of demands) for (const s of d.states) taken.set(s, d.nation);
  const latest = new Set(demands.findLast((d) => d.states.length > 0)?.states);
  const open = conference?.free.filter((s) => !taken.has(s) && owner && conference.losers.includes(owner[s])) ?? [];
  const at = (s: number) => map.view.project(game.states[s].label.lon, game.states[s].label.lat);

  return (
    <div className="peace-marks" aria-hidden="true">
      {open.map((s) => {
        const p = at(s);
        return p.visible && <i key={s} className="open" style={{ left: p.x, top: p.y }} />;
      })}
      {[...taken].map(([s, nation]) => {
        const p = at(s);
        return p.visible && game.nations[nation] && (
          <span key={s} className={latest.has(s) ? 'latest' : ''} style={{ left: p.x, top: p.y }}><Flag nation={game.nations[nation]} width={24} /></span>
        );
      })}
    </div>
  );
}
