import type { ByteSource } from './byteSource.ts';
import { openDecrypted } from './decrypt.ts';
import { JsonPicker } from './jsonPick.ts';
import { ZipArchive } from './zip.ts';

export interface TwcCalendar {
  yearLength: number;
  months: { name: string; days: number }[];
  weekEnabled: boolean;
  weekDays: string[];
  epoch: { year: number; dayOfYear: number; hour: number };
  equinoxDay: number;
}

export interface TwcLayer {
  id: string;
  type: string;
  name: string;
  [key: string]: unknown;
}

export interface TwcProject {
  worldName: string;
  planetDiameter: number;
  axialTilt: number;
  averageTemperature: number;
  globalWetness: number;
  canvasResolution: { width: number; height: number };
  calendar: TwcCalendar;
  liveYear: number;
  currentSeason: number;
  weatherSeed: number;
  skyColor: string;
  waterColor: string;
  starType: string;
  windsSettings: { dayHours: number };
  worldMode?: string;
  layers: TwcLayer[];
}

export type NumberArray =
  | Int8Array<ArrayBuffer>
  | Uint8Array<ArrayBuffer>
  | Uint8ClampedArray<ArrayBuffer>
  | Int16Array<ArrayBuffer>
  | Uint16Array<ArrayBuffer>
  | Int32Array<ArrayBuffer>
  | Uint32Array<ArrayBuffer>
  | Float32Array<ArrayBuffer>
  | Float64Array<ArrayBuffer>;

const ARRAY_TYPES: Record<string, new (buffer: ArrayBuffer) => NumberArray> = {
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
};

interface Manifest {
  buffers?: Record<string, { file: string; type: string }>;
}

const DEFAULTS = {
  worldName: 'World',
  planetDiameter: 12742,
  axialTilt: 23.5,
  averageTemperature: 15,
  globalWetness: 1,
  liveYear: 1,
  currentSeason: 0.25,
  weatherSeed: 1,
  skyColor: '#59a6ff',
  waterColor: '#163242',
  starType: 'G2V',
  windsSettings: { dayHours: 24 },
};

/** An open .twc project. Layers are read one at a time, only when asked for. */
export class TwcFile {
  readonly name: string;
  readonly project: TwcProject;
  readonly zip: ZipArchive;
  private readonly manifests = new Map<string, Manifest | null>();

  private constructor(name: string, zip: ZipArchive, project: TwcProject) {
    this.name = name;
    this.zip = zip;
    this.project = project;
  }

  static async open(source: ByteSource): Promise<TwcFile> {
    const zip = await ZipArchive.open(await openDecrypted(source));
    if (!zip.has('project.json')) throw new Error('This file is not a World Crucible project (.twc).');
    const raw = JSON.parse(await zip.text('project.json')) as Partial<TwcProject>;
    if (!Array.isArray(raw.layers) || !raw.canvasResolution) {
      throw new Error('This project was saved in a way this version cannot read.');
    }
    return new TwcFile(source.name, zip, { ...DEFAULTS, ...raw } as TwcProject);
  }

  get width(): number {
    return this.project.canvasResolution.width;
  }

  get height(): number {
    return this.project.canvasResolution.height;
  }

  /** The first layer of the given types, in order of preference. */
  layer(...types: string[]): TwcLayer | null {
    for (const type of types) {
      const found = this.project.layers.find((l) => l.type === type && this.zip.has(`data/${l.id}/manifest.json`));
      if (found) return found;
    }
    return null;
  }

  private async manifest(layer: TwcLayer): Promise<Manifest | null> {
    let m = this.manifests.get(layer.id);
    if (m === undefined) {
      const path = `data/${layer.id}/manifest.json`;
      m = this.zip.has(path) ? (JSON.parse(await this.zip.text(path)) as Manifest) : null;
      this.manifests.set(layer.id, m);
    }
    return m;
  }

  async bufferNames(layer: TwcLayer): Promise<string[]> {
    return Object.keys((await this.manifest(layer))?.buffers ?? {});
  }

  /** Reads one of a layer's arrays, or null when the layer does not have it. */
  async buffer(layer: TwcLayer | null, name: string): Promise<NumberArray | null> {
    if (!layer) return null;
    const info = (await this.manifest(layer))?.buffers?.[name];
    if (!info) return null;
    const Type = ARRAY_TYPES[info.type];
    const path = `data/${layer.id}/${info.file}`;
    if (!Type || !this.zip.has(path)) return null;
    return new Type((await this.zip.read(path)).buffer);
  }

  /** Reads a per-pixel array and checks that it covers the whole map. */
  async grid(layer: TwcLayer | null, name: string): Promise<NumberArray | null> {
    const array = await this.buffer(layer, name);
    return array && array.length === this.width * this.height ? array : null;
  }

  /** Reads only the named values from a layer's data.json. */
  async values(layer: TwcLayer | null, keys: string[]): Promise<Record<string, unknown>> {
    const path = layer && `data/${layer.id}/data.json`;
    if (!path || !this.zip.has(path)) return {};
    const picker = new JsonPicker(keys);
    await this.zip.scan(path, (piece) => picker.push(piece));
    return picker.result;
  }
}
