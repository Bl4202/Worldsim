import { flownFlag, FLAG_HEIGHT, FLAG_WIDTH } from '../content/flags.ts';
import { ARMOURED, INFANTRY, MOTORISED } from '../content/forces.ts';
import type { GameWorld, NationInfo } from '../mapbuild/gameWorld.ts';
import { DEG, lonLatToVec } from '../shared/geo.ts';
import { BATTLE_SIZE, FIGHTING, type Frame, MOVING, RETREATING, UNIT_SIZE } from '../sim/report.ts';
import { quickProjector } from './cityLabels.ts';
import type { MapView } from './mapView.ts';

type Vec = [number, number, number];

/** Divisions of one nation that share a counter. */
export interface UnitGroup {
  /** The same as long as the nation keeps troops in this place. */
  key: number;
  nation: number;
  count: number;
  /** The most common kind, as a position in DIVISIONS. */
  kind: number;
  /** Averages, from 0 to 1. */
  org: number;
  strength: number;
  atSea: boolean;
  /** Middle of the group, as a direction from the planet's centre. */
  at: Vec;
  /** Where most of them march, or -1. Only known when every province has its own counter. */
  next: number;
}

/** How close divisions must stand to share a counter: in one province, in one state, or in one region. */
export type Closeness = 0 | 1 | 2;
/** From this many km per pixel on, counters are for whole states, for regions, and gone. */
const STATES_FROM = 2.1;
const REGIONS_FROM = 6.5;
const GONE_FROM = 17;
/** Armies of nations at peace only show closer than this. */
const PEACE_FROM = 3.2;
const REGION_KM = 1300;

export const closenessAt = (kmPerPx: number): Closeness => (kmPerPx < STATES_FROM ? 0 : kmPerPx < REGIONS_FROM ? 1 : 2);

const EASE_MS = 110;
const FADE_MS = 130;
const FLAG_W = 18;
const FLAG_H = 12;
const PLATE_H = 16;
/** Height of a counter with its bars and a little room. */
const COUNTER_H = PLATE_H + 7;
const FONT = '600 11px Futura, "Century Gothic", system-ui, sans-serif';
const GROUND = 'rgba(20, 21, 25, 0.93)';
const INK = '#f4f1e8';
const ORG = '#63c977';
const STRENGTH = '#eda63a';

/** Size of a battle's ring at each closeness. */
const RING = [12.5, 10, 8] as const;
interface Ring {
  x: number;
  y: number;
  attacker: number;
  defender: number;
  odds: number;
  count: number;
}

interface Counter {
  group: UnitGroup;
  at: Vec;
  shown: number;
  wanted: boolean;
}

/** Armies, marches and battles, drawn on their own canvas over the map. */
export class UnitLayer {
  private readonly context: CanvasRenderingContext2D;
  private readonly land: number;
  /** Direction of every province, and the state and region that its divisions count for. */
  private readonly vec: Vec[];
  private readonly regions: [Int32Array, Int32Array, Int32Array];
  private nations: NationInfo[];
  private readonly flags = new Map<NationInfo, { lord: NationInfo | undefined; picture: HTMLCanvasElement }>();
  private overlords: readonly number[] = [];
  private frame: Frame | null = null;
  private atWar: ReadonlySet<number> = new Set();
  private grouped: { frame: Frame | null; closeness: Closeness; peace: boolean; atWar: ReadonlySet<number> } | null = null;
  private counters = new Map<number, Counter>();
  private last = 0;

  constructor(canvas: HTMLCanvasElement, game: GameWorld, radiusKm: number) {
    this.context = canvas.getContext('2d')!;
    const { center, land, state } = game.provinces;
    this.land = land;
    this.vec = Array.from({ length: center.length / 2 }, (_, p) => lonLatToVec(center[p * 2], center[p * 2 + 1]));
    this.regions = places(center, state, land, radiusKm);
    this.nations = game.nations;
  }

  setWorld(game: GameWorld): void {
    this.nations = game.nations;
  }

  setFrame(frame: Frame | null): void {
    this.frame = frame;
  }

  /** Who every nation is a subject of, which shows on its flag. */
  setOverlords(overlords: readonly number[]): void {
    this.overlords = overlords;
  }

  setAtWar(nations: ReadonlySet<number>): void {
    this.atWar = nations;
  }

  /** Draws everything for this view. Returns true while counters are still on their way. */
  draw(view: MapView, strength: number, pixelRatio: number, now: number): boolean {
    const { context } = this;
    const { canvas } = context;
    const [w, h] = [Math.round(view.width * pixelRatio), Math.round(view.height * pixelRatio)];
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, w, h);
    const passed = Math.min(100, Math.max(0, now - this.last));
    this.last = now;
    if (strength <= 0 || !this.frame) {
      this.counters.clear();
      this.grouped = null;
      return false;
    }
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.globalAlpha = strength;
    this.regroup(view.kmPerPx);
    const project = quickProjector(view);
    const inside = (at: [number, number] | null, room: number): at is [number, number] =>
      !!at && at[0] > -room && at[1] > -room && at[0] < view.width + room && at[1] < view.height + room;

    const ease = 1 - Math.exp(-passed / EASE_MS);
    let busy = false;
    const seen: { c: Counter; x: number; y: number }[] = [];
    for (const [key, c] of this.counters) {
      const goal = c.wanted ? 1 : 0;
      c.shown = goal > c.shown ? Math.min(goal, c.shown + passed / FADE_MS) : Math.max(goal, c.shown - passed / FADE_MS);
      if (c.shown === 0 && !c.wanted) {
        this.counters.delete(key);
        continue;
      }
      const { at } = c.group;
      const apart = Math.hypot(at[0] - c.at[0], at[1] - c.at[1], at[2] - c.at[2]);
      c.at = apart > 0.2 || apart * view.radiusKm < 0.2 * view.kmPerPx ? at : unit(c.at.map((v, i) => v + (at[i] - v) * ease) as Vec);
      if (c.at !== at || c.shown !== goal) busy = true;
      const spot = project(c.at);
      if (inside(spot, 40)) seen.push({ c, x: spot[0], y: spot[1] });
    }

    const close = closenessAt(view.kmPerPx);
    if (close === 0) this.drawMarches(seen, project, strength);
    if (close < 2) this.drawAttacks(project, inside, close);
    // Counters move down a little when a battle or another counter is in their place.
    const rings = this.findBattles(project, inside, close);
    const taken = rings.map((r) => ({ x: r.x, y: r.y, w: RING[close] + 24, h: RING[close] + COUNTER_H / 2 }));
    seen.sort((a, b) => a.y - b.y || a.c.group.key - b.c.group.key);
    for (const s of seen) {
      for (let tries = 0; tries < 5; tries++) {
        const other = taken.find((o) => Math.abs(o.x - s.x) < o.w && Math.abs(o.y - s.y) < o.h - 0.1);
        if (!other) break;
        s.y = other.y + other.h;
      }
      taken.push({ x: s.x, y: s.y, w: 44, h: COUNTER_H });
      context.globalAlpha = strength * s.c.shown;
      this.drawCounter(s.c.group, s.x, s.y, close === 0);
    }
    context.globalAlpha = strength;
    this.drawBattles(rings, close);
    return busy;
  }

  // ---- who stands where ----------------------------------------------------------------------------

  private regroup(kmPerPx: number): void {
    const { frame, atWar } = this;
    const closeness = closenessAt(kmPerPx);
    const peace = kmPerPx < PEACE_FROM;
    const old = this.grouped;
    if (old && old.frame === frame && old.closeness === closeness && old.peace === peace && old.atWar === atWar) return;
    this.grouped = { frame, closeness, peace, atWar };
    for (const c of this.counters.values()) c.wanted = false;
    if (kmPerPx >= GONE_FROM) return;
    const groups = groupUnits(frame!.units, this.vec, this.regions[closeness], this.land, closeness, (n) => peace || atWar.has(n));
    for (const group of groups) {
      const counter = this.counters.get(group.key);
      if (counter) Object.assign(counter, { group, wanted: true });
      else this.counters.set(group.key, { group, at: group.at, shown: 0, wanted: true });
    }
  }

  // ---- pictures --------------------------------------------------------------------------------------

  private flagOf(nation: number): HTMLCanvasElement | null {
    const info = this.nations[nation];
    if (!info) return null;
    const lord = this.nations[this.overlords[nation]];
    const kept = this.flags.get(info);
    if (kept && kept.lord === lord) return kept.picture;
    if (this.flags.size > 600) this.flags.clear();
    const picture = Object.assign(document.createElement('canvas'), { width: FLAG_W * 3, height: FLAG_H * 3 });
    const c = picture.getContext('2d')!;
    c.scale((FLAG_W * 3) / FLAG_WIDTH, (FLAG_H * 3) / FLAG_HEIGHT);
    for (const { d, fill, at } of flownFlag(info, lord)) {
      c.save();
      if (at) {
        c.translate(at[0], at[1]);
        c.scale(at[2], at[2]);
      }
      c.fillStyle = fill;
      c.fill(new Path2D(d));
      c.restore();
    }
    this.flags.set(info, { lord, picture });
    return picture;
  }

  /** The colour of a nation, light enough to stand out from its own land. */
  private colorOf(nation: number, lighter = 0): string {
    const color = this.nations[nation]?.color ?? [150, 146, 138];
    return `rgb(${color.map((v) => Math.round(v + (255 - v) * lighter)).join(' ')})`;
  }

  /** A plate with the flag, the kind of troops, their number, and bars for organisation and strength. */
  private drawCounter(group: UnitGroup, x: number, y: number, detailed: boolean): void {
    const c = this.context;
    c.font = FONT;
    const text = String(group.count);
    const sign = detailed || group.atSea ? 15 : 0;
    const width = FLAG_W + 5 + sign + (detailed && group.count === 1 ? 0 : c.measureText(text).width + 4) + 2;
    const [left, top] = [Math.round(x - width / 2), Math.round(y - PLATE_H / 2)];
    c.fillStyle = GROUND;
    c.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    c.lineWidth = 1;
    c.beginPath();
    c.roundRect(left - 0.5, top - 0.5, width + 1, PLATE_H + 6, 2.5);
    c.fill();
    c.stroke();
    const flag = this.flagOf(group.nation);
    if (flag) c.drawImage(flag, left + 2, top + 2, FLAG_W, FLAG_H);
    if (sign > 0) this.drawSign(group, left + FLAG_W + 5, top + 3);
    if (!detailed || group.count > 1) {
      c.fillStyle = INK;
      c.textBaseline = 'middle';
      c.fillText(text, left + FLAG_W + 5 + sign, top + PLATE_H / 2 + 0.5);
    }
    const bar = (at: number, color: string, part: number) => {
      c.fillStyle = 'rgba(255, 255, 255, 0.14)';
      c.fillRect(left + 2, at, width - 4, 1.5);
      c.fillStyle = color;
      c.fillRect(left + 2, at, (width - 4) * Math.max(0, Math.min(1, part)), 1.5);
    };
    bar(top + PLATE_H - 0.5, ORG, group.org);
    bar(top + PLATE_H + 2, STRENGTH, group.strength);
  }

  /** The kind of troops as soldiers draw it on their maps: a box with a cross, an oval and so on. */
  private drawSign(group: UnitGroup, x: number, y: number): void {
    const c = this.context;
    const [w, h] = [12, 8.5];
    c.strokeStyle = INK;
    c.lineWidth = 1;
    c.beginPath();
    if (group.atSea) {
      c.moveTo(x, y + 5.5);
      c.lineTo(x + w, y + 5.5);
      c.lineTo(x + w - 2.5, y + h);
      c.lineTo(x + 2, y + h);
      c.closePath();
      c.moveTo(x + 4, y + 5.5);
      c.lineTo(x + 4, y + 1.5);
      c.lineTo(x + 8, y + 1.5);
      c.lineTo(x + 8, y + 5.5);
    } else {
      c.rect(x + 0.5, y + 0.5, w - 1, h - 1);
      if (group.kind === ARMOURED) c.roundRect(x + 2.5, y + 2.2, w - 5, h - 4.4, 2);
      else {
        c.moveTo(x + 0.5, y + h - 0.5);
        c.lineTo(x + w - 0.5, y + 0.5);
        if (group.kind === INFANTRY || group.kind === MOTORISED) {
          c.moveTo(x + 0.5, y + 0.5);
          c.lineTo(x + w - 0.5, y + h - 0.5);
        }
        // Two wheels under the box.
        if (group.kind === MOTORISED) for (const wheel of [3, w - 3.4]) c.rect(x + wheel, y + h + 0.7, 0.4, 0.4);
      }
    }
    c.stroke();
  }

  private arrow(from: [number, number], to: [number, number], width: number, color: string): void {
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const length = Math.hypot(dx, dy);
    if (length < 8 || length > 1200) return;
    const [ux, uy] = [dx / length, dy / length];
    const head = Math.min(length * 0.5, width * 2.1);
    const point = (along: number, side: number): [number, number] => [from[0] + ux * along - uy * side, from[1] + uy * along + ux * side];
    const c = this.context;
    c.beginPath();
    c.moveTo(...point(0, width * 0.22));
    c.lineTo(...point(length - head, width * 0.5));
    c.lineTo(...point(length - head, width));
    c.lineTo(...to);
    c.lineTo(...point(length - head, -width));
    c.lineTo(...point(length - head, -width * 0.5));
    c.lineTo(...point(0, -width * 0.22));
    c.closePath();
    c.fillStyle = color;
    c.strokeStyle = 'rgba(12, 12, 15, 0.85)';
    c.lineWidth = 1.2;
    c.fill();
    c.stroke();
  }

  private drawMarches(seen: { c: Counter; x: number; y: number }[], project: (v: Vec) => [number, number] | null, strength: number): void {
    for (const { c, x, y } of seen) {
      const { next, nation } = c.group;
      const to = next >= 0 ? project(this.vec[next]) : null;
      if (!to) continue;
      this.context.globalAlpha = strength * c.shown * 0.85;
      this.arrow([x, y], to, 4, this.colorOf(nation, 0.35));
    }
    this.context.globalAlpha = strength;
  }

  private drawAttacks(project: (v: Vec) => [number, number] | null, inside: (at: [number, number] | null, room: number) => at is [number, number], close: Closeness): void {
    const { battles } = this.frame!;
    for (let b = 0; b < battles.length; b += BATTLE_SIZE) {
      const from = project(this.vec[battles[b + 1]]);
      const to = project(this.vec[battles[b]]);
      if (inside(from, 200) && inside(to, 200)) this.arrow(from, to, close === 0 ? 8 : 4.5, this.colorOf(battles[b + 2], 0.3));
    }
  }

  /** Where the battles show on the screen. Those in one spot share a ring. */
  private findBattles(project: (v: Vec) => [number, number] | null, inside: (at: [number, number] | null, room: number) => at is [number, number], close: Closeness): Ring[] {
    const r = RING[close];
    const rings: Ring[] = [];
    const { battles } = this.frame!;
    for (let b = 0; b < battles.length; b += BATTLE_SIZE) {
      const [province, from, attacker, defender, odds] = battles.subarray(b, b + 5);
      const middle = unit(this.vec[province].map((v, i) => v * 0.5 + this.vec[from][i] * 0.5) as Vec);
      const at = project(middle);
      if (!inside(at, 20)) continue;
      const near = rings.find((o) => Math.hypot(o.x - at[0], o.y - at[1]) < r * 2.1);
      if (near) {
        // The ring stands for the first side's chances in all of them.
        const theirs = near.attacker === attacker || near.defender === defender ? odds : 1 - odds;
        near.odds = (near.odds * near.count + theirs) / ++near.count;
      } else rings.push({ x: at[0], y: at[1], attacker, defender, odds, count: 1 });
    }
    return rings;
  }

  /** A ring for every battle. The attacker's share of it is its chance to win. */
  private drawBattles(rings: readonly Ring[], close: Closeness): void {
    const c = this.context;
    const r = RING[close];
    for (const { x, y, attacker, defender, odds, count } of rings) {
      const start = -Math.PI / 2;
      const turn = start + 2 * Math.PI * Math.max(0.02, Math.min(0.98, odds));
      c.fillStyle = GROUND;
      c.beginPath();
      c.arc(x, y, r + 1.5, 0, 2 * Math.PI);
      c.fill();
      c.lineWidth = r * 0.34;
      for (const [nation, a, b] of [[attacker, start, turn], [defender, turn, start + 2 * Math.PI]] as const) {
        c.strokeStyle = this.colorOf(nation, 0.25);
        c.beginPath();
        c.arc(x, y, r - c.lineWidth / 2, a + 0.08, b - 0.08);
        c.stroke();
      }
      if (close === 0) {
        c.fillStyle = INK;
        c.font = '600 10px Futura, "Century Gothic", system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(String(Math.round(odds * 100)), x, y + 0.5);
        c.textAlign = 'start';
      } else crossedSwords(c, x, y, r * 0.42);
      if (count > 1 && close < 2) {
        c.fillStyle = INK;
        c.font = '600 9px Futura, "Century Gothic", system-ui, sans-serif';
        c.textBaseline = 'middle';
        c.strokeStyle = GROUND;
        c.lineWidth = 2.5;
        c.strokeText(`×${count}`, x + r + 2, y - r + 3);
        c.fillText(`×${count}`, x + r + 2, y - r + 3);
      }
    }
  }
}

function crossedSwords(c: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  c.strokeStyle = INK;
  c.lineWidth = 1.4;
  c.beginPath();
  for (const side of [-1, 1]) {
    c.moveTo(x - side * r, y - r);
    c.lineTo(x + side * r, y + r);
    c.moveTo(x + side * r * 0.15, y + r * 0.95);
    c.lineTo(x + side * r * 0.95, y + r * 0.15);
  }
  c.stroke();
}

function unit(v: Vec): Vec {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

/** The province, state and region that troops in a province count for. Sea zones are their own states. */
function places(center: Float32Array, state: Uint16Array, land: number, radiusKm: number): [Int32Array, Int32Array, Int32Array] {
  const count = center.length / 2;
  const step = REGION_KM / radiusKm / DEG;
  return [
    Int32Array.from({ length: count }, (_, p) => p),
    Int32Array.from({ length: count }, (_, p) => (p < land ? state[p] : land + p)),
    Int32Array.from({ length: count }, (_, p) => {
      const band = Math.floor((center[p * 2 + 1] + 90) / step);
      const wide = step / Math.max(0.1, Math.cos(Math.min(89, (band + 0.5) * step - 90) * DEG));
      return band * 1000 + Math.floor((center[p * 2] + 180) / wide);
    }),
  ];
}

/** Puts divisions that share a place and a nation together. */
export function groupUnits(
  units: Float32Array, vec: readonly Vec[], placeOf: Int32Array, land: number, closeness: Closeness, wanted: (nation: number) => boolean,
): UnitGroup[] {
  const groups = new Map<number, UnitGroup & { kinds: number[]; marches: Map<number, number> }>();
  for (let u = 0; u < units.length; u += UNIT_SIZE) {
    const [, nation, kind, province, next, progress, org, strength, doing] = units.subarray(u, u + UNIT_SIZE);
    if (!wanted(nation)) continue;
    const key = ((nation * 262_144) + placeOf[province]) * 3 + closeness;
    let g = groups.get(key);
    if (!g) {
      g = { key, nation, count: 0, kind: 0, org: 0, strength: 0, atSea: false, at: [0, 0, 0], next: -1, kinds: [0, 0, 0, 0], marches: new Map() };
      groups.set(key, g);
    }
    g.count++;
    g.kinds[kind]++;
    g.org += org;
    g.strength += strength;
    g.atSea ||= province >= land;
    const [a, b] = [vec[province], vec[next] ?? vec[province]];
    // A division on the road stands between two provinces; one that attacks stays where it is.
    const t = doing === FIGHTING ? 0 : progress;
    for (let i = 0; i < 3; i++) g.at[i] += a[i] + (b[i] - a[i]) * t;
    if (closeness === 0 && next >= 0 && (doing === MOVING || doing === RETREATING)) g.marches.set(next, (g.marches.get(next) ?? 0) + 1);
  }
  return [...groups.values()].map(({ kinds, marches, ...g }): UnitGroup => ({
    ...g, org: g.org / g.count, strength: g.strength / g.count, at: unit(g.at), kind: kinds.indexOf(Math.max(...kinds)),
    next: [...marches].reduce((best, m) => (m[1] > best[1] ? m : best), [-1, 0])[0],
  }));
}
