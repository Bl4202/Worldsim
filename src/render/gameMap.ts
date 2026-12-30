import type { WorldMap } from '../mapbuild/buildTerrain.ts';
import { type Highlight, MapRenderer, type MapStyle } from './mapRenderer.ts';
import { MapView, type ProjectionId } from './mapView.ts';
import type { GameWorld } from '../mapbuild/gameWorld.ts';
import type { Frame } from '../sim/report.ts';
import { UnitLayer } from './unitLayer.ts';

export interface GameMapEvents {
  /** The view moved, zoomed or changed size. */
  onView(view: MapView): void;
  /** The pointer is over another place. The province is null in worlds without nations. */
  onHover(place: [number, number] | null, province: number | null): void;
  onClick(place: [number, number], province: number | null, button: 'left' | 'right'): void;
}

const KEY_PAN: Record<string, [number, number]> = {
  ArrowLeft: [1, 0],
  KeyA: [1, 0],
  ArrowRight: [-1, 0],
  KeyD: [-1, 0],
  ArrowUp: [0, 1],
  KeyW: [0, 1],
  ArrowDown: [0, -1],
  KeyS: [0, -1],
};
const DRAG_THRESHOLD_PX = 4;
const MOVING_PIXELS = 5_000_000;
const isTyping = (e: KeyboardEvent) => e.target instanceof HTMLElement && e.target.matches('input, select, textarea');

/** The interactive map: owns the view, reads mouse and keyboard, and draws only when something changed. */
export class GameMap {
  readonly view: MapView;
  /** Milliseconds between the last frames while the map was moving. */
  frameMs = 0;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: MapRenderer;
  /** Armies are drawn on their own canvas, in the same moment as the map. Null without nations. */
  private readonly armies: UnitLayer | null;
  private readonly armyCanvas: HTMLCanvasElement;
  private readonly events: GameMapEvents;
  private readonly observer: ResizeObserver;
  private readonly abort = new AbortController();
  private style: MapStyle;
  private sun = { lon: 0, lat: 0 };
  private highlight: Highlight = { state: -1, nation: -1, hoveredState: -1 };
  private request = 0;
  private hoverRequest = 0;
  private lastFrame = 0;
  private viewChanged = true;
  private pointerStale = false;
  private lastDraw = 0;
  private sharpen: ReturnType<typeof setTimeout> | undefined;
  private readonly keys = new Set<string>();
  private pointer: { x: number; y: number } | null = null;
  private drag: { x: number; y: number; place: [number, number] | null; moved: boolean } | null = null;
  private spin = { x: 0, y: 0 };
  private zoom: { target: number; place: [number, number] | null; x: number; y: number } | null = null;
  private flight: { from: [number, number, number]; to: [number, number, number]; start: number; ms: number } | null = null;

  constructor(canvas: HTMLCanvasElement, armyCanvas: HTMLCanvasElement, map: WorldMap, style: MapStyle, events: GameMapEvents) {
    this.canvas = canvas;
    this.armyCanvas = armyCanvas;
    this.style = style;
    this.events = events;
    this.view = new MapView(map.radiusKm);
    this.renderer = new MapRenderer(canvas, map);
    this.armies = map.game && new UnitLayer(armyCanvas, map.game, map.radiusKm);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas.parentElement ?? canvas);
    this.resize();
    const largest = map.stats.landmasses[0];
    if (largest) Object.assign(this.view, { lon: largest.lon, lat: largest.lat * 0.6 });
    this.view.kmPerPx = this.view.wholeWorldKmPerPx;
    this.view.clamp();
    this.listen();
  }

  // ---- what the rest of the game can ask of the map ------------------------------------------------

  setStyle(style: MapStyle): void {
    this.style = style;
    this.invalidate();
  }

  /** Shows nations and their land as they are now. */
  setWorld(game: GameWorld): void {
    this.renderer.setWorld(game);
    this.armies?.setWorld(game);
    this.invalidate();
  }

  /** Where every division and battle is now. */
  setFrame(frame: Frame | null): void {
    this.armies?.setFrame(frame);
    this.invalidate();
  }

  /** Nations whose armies show from afar. */
  setAtWar(nations: ReadonlySet<number>): void {
    this.armies?.setAtWar(nations);
    this.invalidate();
  }

  setOverlords(overlords: readonly number[]): void {
    this.armies?.setOverlords(overlords);
    this.invalidate();
  }

  /** Outlines a state and its nation, and brightens the state under the pointer. */
  setHighlight(highlight: Highlight): void {
    const { state, nation, hoveredState } = this.highlight;
    if (highlight.state === state && highlight.nation === nation && highlight.hoveredState === hoveredState) return;
    this.highlight = highlight;
    this.invalidate();
  }

  setSun(lon: number, lat: number): void {
    if (lon === this.sun.lon && lat === this.sun.lat) return;
    this.sun = { lon, lat };
    this.invalidate();
  }

  setProjection(projection: ProjectionId): void {
    if (projection === this.view.projection) return;
    const wasWhole = this.view.kmPerPx > this.view.wholeWorldKmPerPx * 0.92;
    this.view.projection = projection;
    if (wasWhole) this.view.kmPerPx = this.view.wholeWorldKmPerPx;
    this.changed();
  }

  setCenter(lon: number, lat: number): void {
    this.stop();
    this.view.lon = lon;
    this.view.lat = lat;
    this.changed();
  }

  zoomBy(factor: number): void {
    this.zoomTo((this.zoom?.target ?? this.view.kmPerPx) * factor, this.view.width / 2, this.view.height / 2);
  }

  /** Shows the whole world again. */
  home(): void {
    this.flyTo(this.view.lon, this.view.flat ? 0 : this.view.lat * 0.4, this.view.wholeWorldKmPerPx);
  }

  /** Glides to a place. When a panel covers the left of the map, the place lands in the middle of what is left. */
  flyTo(lon: number, lat: number, kmPerPx = Math.min(this.view.kmPerPx, this.view.wholeWorldKmPerPx * 0.3), coveredPx = 0): void {
    this.stop();
    const v = this.view;
    if (coveredPx > 0) {
      const there = Object.assign(new MapView(v.radiusKm), v, { lon, lat, kmPerPx });
      there.clamp();
      [lon, lat] = there.unproject((v.width - coveredPx) / 2, v.height / 2) ?? [lon, lat];
    }
    const turn = ((((lon - v.lon + 180) % 360) + 360) % 360) - 180;
    const far = Math.min(1, Math.hypot(turn, lat - v.lat) / 120);
    this.flight = {
      from: [v.lon, v.lat, Math.log(v.kmPerPx)],
      to: [v.lon + turn, lat, Math.log(kmPerPx)],
      start: performance.now(),
      ms: 450 + 900 * far,
    };
    this.invalidate();
  }

  picture(style: MapStyle): string {
    return this.renderer.picture(this.view, style);
  }

  /** The current picture as a PNG at full quality. */
  async export(): Promise<Blob> {
    this.draw(Math.max(2, window.devicePixelRatio));
    const whole = Object.assign(document.createElement('canvas'), { width: this.canvas.width, height: this.canvas.height });
    const context = whole.getContext('2d')!;
    for (const layer of [this.canvas, this.armyCanvas]) context.drawImage(layer, 0, 0, whole.width, whole.height);
    this.invalidate();
    return new Promise((resolve, reject) =>
      whole.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be saved.'))), 'image/png'),
    );
  }

  dispose(): void {
    cancelAnimationFrame(this.request);
    cancelAnimationFrame(this.hoverRequest);
    clearTimeout(this.sharpen);
    this.request = -1;
    this.abort.abort();
    this.observer.disconnect();
    this.renderer.dispose();
  }

  invalidate(): void {
    if (this.request === 0) this.request = requestAnimationFrame((t) => this.frame(t));
  }

  // ---- drawing -------------------------------------------------------------------------------------

  private changed(): void {
    this.view.clamp();
    this.viewChanged = true;
    this.invalidate();
  }

  private stop(): void {
    this.flight = null;
    this.zoom = null;
    this.spin = { x: 0, y: 0 };
  }

  private resize(): void {
    const box = (this.canvas.parentElement ?? this.canvas).getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return;
    const wasWhole = this.view.height > 1 && this.view.kmPerPx > this.view.wholeWorldKmPerPx * 0.92;
    this.view.width = Math.round(box.width);
    this.view.height = Math.round(box.height);
    if (wasWhole) this.view.kmPerPx = this.view.wholeWorldKmPerPx;
    this.changed();
  }

  private frame(now: number): void {
    this.request = 0;
    const dt = Math.min(64, now - this.lastFrame);
    const moving = this.animate(now, dt);
    if (moving && dt < 64) this.frameMs = this.frameMs ? this.frameMs * 0.9 + dt * 0.1 : dt;
    this.lastFrame = now;
    if (this.viewChanged) {
      this.viewChanged = false;
      this.events.onView(this.view);
      this.pointerStale = true;
    }
    // Once the map stands still, something else may lie under the pointer.
    if (this.pointerStale && !moving) {
      this.pointerStale = false;
      this.lookUnderPointer();
    }
    const busy = moving || this.drag?.moved || now - this.lastDraw < 50;
    this.lastDraw = now;
    const fading = this.draw(busy ? this.movingRatio : this.stillRatio, now);
    if (moving || fading) this.invalidate();
    else if (busy && this.movingRatio < this.stillRatio) this.sharpenSoon();
  }

  /** Finds what lies under the pointer, at most once per frame. */
  private lookUnderPointer(): void {
    if (this.hoverRequest !== 0 || this.request === -1) return;
    this.hoverRequest = requestAnimationFrame(() => {
      this.hoverRequest = 0;
      if (this.drag?.moved) return;
      const place = this.pointer && this.view.unproject(this.pointer.x, this.pointer.y);
      this.events.onHover(place, place && this.provinceAt(this.pointer!.x, this.pointer!.y));
    });
  }

  /** The province drawn at a pixel, or null for the sky. */
  provinceAt(x: number, y: number): number | null {
    return this.renderer.pick(this.view, this.style, x, y, this.stillRatio);
  }

  /** Extra sharpness on ordinary screens, native on Retina. */
  private get stillRatio(): number {
    return Math.max(1.5, Math.min(2, window.devicePixelRatio));
  }

  /** On very large screens, moving pictures use fewer pixels so they stay smooth. */
  private get movingRatio(): number {
    return Math.max(1, Math.min(this.stillRatio, Math.sqrt(MOVING_PIXELS / (this.view.width * this.view.height))));
  }

  private sharpenSoon(): void {
    clearTimeout(this.sharpen);
    this.sharpen = setTimeout(() => this.invalidate(), 120);
  }

  private draw(pixelRatio: number, now = performance.now()): boolean {
    const fading = this.renderer.render(this.view, this.style, this.sun, pixelRatio, this.highlight, now);
    return (this.armies?.draw(this.view, this.style.armies, this.stillRatio, now) ?? false) || fading;
  }

  /** Moves the view one step. Returns true while something still moves. */
  private animate(now: number, dt: number): boolean {
    const v = this.view;
    let moving = false;

    if (this.flight) {
      const t = Math.min(1, (now - this.flight.start) / this.flight.ms);
      const s = t * t * (3 - 2 * t);
      const [a, b] = [this.flight.from, this.flight.to];
      v.lon = a[0] + (b[0] - a[0]) * s;
      v.lat = a[1] + (b[1] - a[1]) * s;
      v.kmPerPx = Math.exp(a[2] + (b[2] - a[2]) * s);
      if (t >= 1) this.flight = null;
      moving = true;
    }

    if (this.keys.size > 0) {
      const step = dt * 0.9;
      for (const code of this.keys) v.pan(KEY_PAN[code][0] * step, KEY_PAN[code][1] * step);
      moving = true;
    }

    if (!this.drag && Math.hypot(this.spin.x, this.spin.y) > 0.02) {
      v.pan(this.spin.x * dt, this.spin.y * dt);
      const slow = Math.exp(-dt / 170);
      this.spin = { x: this.spin.x * slow, y: this.spin.y * slow };
      moving = true;
    }

    if (this.zoom) {
      const z = this.zoom;
      const left = Math.log(z.target / v.kmPerPx);
      const done = Math.abs(left) < 0.002;
      v.kmPerPx = done ? z.target : v.kmPerPx * Math.exp(left * (1 - Math.exp(-dt / 65)));
      v.clamp();
      if (z.place && Math.abs(z.place[1]) < 78 && Math.abs(v.lat) < 78) v.moveTo(z.place, z.x, z.y);
      if (done) this.zoom = null;
      moving = true;
    }

    if (moving) {
      v.clamp();
      this.viewChanged = true;
    }
    return moving;
  }

  private zoomTo(target: number, x: number, y: number): void {
    this.flight = null;
    this.zoom = { target: Math.max(0.4, Math.min(this.view.maxKmPerPx, target)), place: this.view.unproject(x, y), x, y };
    this.invalidate();
  }

  // ---- mouse and keyboard --------------------------------------------------------------------------

  private listen(): void {
    const { canvas } = this;
    const options = { signal: this.abort.signal };
    const at = (e: MouseEvent) => {
      const box = canvas.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button > 1) return;
      canvas.setPointerCapture(e.pointerId);
      this.stop();
      const { x, y } = at(e);
      this.drag = { x, y, place: this.view.unproject(x, y), moved: false };
    }, options);

    canvas.addEventListener('pointermove', (e) => {
      const { x, y } = at(e);
      const before = this.pointer;
      this.pointer = { x, y };
      const drag = this.drag;
      if (!drag) {
        this.lookUnderPointer();
        return;
      }
      if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      const dx = x - (before?.x ?? x);
      const dy = y - (before?.y ?? y);
      const steady = drag.place && Math.abs(drag.place[1]) < 72 && Math.abs(this.view.lat) < 72 && this.view.unproject(x, y);
      if (steady) this.view.moveTo(drag.place!, x, y);
      else this.view.pan(dx, dy);
      const dt = Math.max(1, e.timeStamp - (this.lastMove || e.timeStamp - 16));
      this.lastMove = e.timeStamp;
      this.spin = { x: this.spin.x * 0.6 + (dx / dt) * 0.4, y: this.spin.y * 0.6 + (dy / dt) * 0.4 };
      this.changed();
    }, options);

    const release = (e: PointerEvent) => {
      const drag = this.drag;
      this.drag = null;
      if (!drag) return;
      if (!drag.moved) {
        this.spin = { x: 0, y: 0 };
        if (e.type === 'pointerup' && drag.place) this.events.onClick(drag.place, this.provinceAt(drag.x, drag.y), 'left');
      } else if (e.timeStamp - this.lastMove > 60) {
        this.spin = { x: 0, y: 0 };
      }
      this.invalidate();
    };
    canvas.addEventListener('pointerup', release, options);
    canvas.addEventListener('pointercancel', release, options);
    canvas.addEventListener('pointerleave', () => {
      this.pointer = null;
      this.events.onHover(null, null);
    }, options);
    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const { x, y } = at(e);
      const place = this.view.unproject(x, y);
      if (place) this.events.onClick(place, this.provinceAt(x, y), 'right');
    }, options);

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const { x, y } = at(e);
      const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 18 : 1;
      // Pinching on a trackpad arrives as a wheel event with ctrlKey and small steps.
      const speed = e.ctrlKey ? 0.011 : 0.0017;
      this.zoomTo((this.zoom?.target ?? this.view.kmPerPx) * Math.exp(e.deltaY * lines * speed), x, y);
    }, { ...options, passive: false });

    window.addEventListener('keydown', (e) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (KEY_PAN[e.code]) {
        this.flight = null;
        this.keys.add(e.code);
        this.invalidate();
      } else if (e.key === '+' || e.key === '=') this.zoomBy(0.7);
      else if (e.key === '-') this.zoomBy(1 / 0.7);
      else if (e.key === 'Home') this.home();
      else return;
      e.preventDefault();
    }, options);
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), options);
    window.addEventListener('blur', () => this.keys.clear(), options);
  }

  private lastMove = 0;
}
