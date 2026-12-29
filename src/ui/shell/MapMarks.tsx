import { type Place, useApp } from '../../app/store.ts';
import { angleBetween, lonLatToVec, vecToLonLat } from '../../shared/geo.ts';
import type { MapView } from '../../render/mapView.ts';
import { formatNumber } from '../format.ts';

/** Pin, ruler and scale bar, drawn on top of the map. */
export function MapMarks() {
  const map = useApp((s) => s.map);
  const version = useApp((s) => s.view.version);
  const pin = useApp((s) => s.pin);
  const pinName = useApp((s) => s.pinName);
  const ruler = useApp((s) => s.ruler);
  if (!map || version === 0) return null;
  const { view } = map;
  const at = pin && view.project(...pin);
  const ends = ruler.map((r) => view.project(...r));
  const last = ends.at(-1);
  return (
    <>
      <svg className="marks" width={view.width} height={view.height}>
        {ruler.length === 2 && <path className="ruler" d={greatCircle(view, ruler[0], ruler[1])} />}
        {ends.map((e, i) => e.visible && <circle key={i} className="ruler-end" cx={e.x} cy={e.y} r={4} />)}
        {ruler.length === 2 && last?.visible && (
          <text className="ruler-text" x={last.x + 10} y={last.y - 8}>
            {formatNumber(angleBetween(...ruler[0], ...ruler[1]) * view.radiusKm)} km
          </text>
        )}
        {at?.visible && (
          <g className="pin" transform={`translate(${at.x} ${at.y})`}>
            <circle r={9} /><path d="M0-15V-5M0 15V5M-15 0H-5M15 0H5" /><circle r={1.5} className="dot" />
            {pinName && <text x={16} y={-10}>{pinName}</text>}
          </g>
        )}
      </svg>
      <ScaleBar kmPerPx={view.groundKmPerPx} />
    </>
  );
}

function greatCircle(view: MapView, a: Place, b: Place): string {
  const va = lonLatToVec(...a);
  const vb = lonLatToVec(...b);
  const angle = angleBetween(...a, ...b);
  const steps = Math.max(2, Math.ceil(angle * 48));
  let path = '';
  let before: { x: number; visible: boolean } | null = null;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const s = Math.sin(angle) || 1;
    const wa = angle < 1e-6 ? 1 - t : Math.sin((1 - t) * angle) / s;
    const wb = angle < 1e-6 ? t : Math.sin(t * angle) / s;
    const p = view.project(...vecToLonLat(va[0] * wa + vb[0] * wb, va[1] * wa + vb[1] * wb, va[2] * wa + vb[2] * wb));
    const shown = p.visible || !!view.flat;
    // On flat maps the line leaves at one edge and comes back at the other.
    const jumped = before && Math.abs(p.x - before.x) > view.width / 2;
    if (shown) path += `${!before?.visible || jumped ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    before = { x: p.x, visible: shown };
  }
  return path;
}

function ScaleBar({ kmPerPx }: { kmPerPx: number }) {
  const room = kmPerPx * 130;
  const power = 10 ** Math.floor(Math.log10(room));
  const km = [5, 2, 1].map((m) => m * power).find((v) => v <= room)!;
  return <div className="scale" style={{ width: km / kmPerPx }}>{km >= 1 ? formatNumber(km) : km} km</div>;
}
