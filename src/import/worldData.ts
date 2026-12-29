import { pipelineSteps, type PipelineStep } from './contents.ts';
import type { TwcCalendar, TwcFile } from './twcReader.ts';

/** A tectonic plate. Its number on the map is its position in the list. */
export interface Plate {
  /** Rotation axis times speed: a point p on the plate moves along cross(motion, p). */
  motion: [number, number, number];
  /** The point the plate grew from. */
  center: [number, number, number];
}

interface TwcPlate {
  eulerPole: { x: number; y: number; z: number };
  angularVelocity: number;
}

/** TWC keeps plates in a mirrored, z-up space, unlike all its other data. This brings them into ours. */
function readPlates(plates: unknown, seeds: unknown): Plate[] {
  if (!Array.isArray(plates) || !Array.isArray(seeds)) return [];
  return (plates as TwcPlate[]).map(({ eulerPole: e, angularVelocity: speed }, i) => {
    const seed = (seeds as { x: number; y: number; z: number }[])[i] ?? { x: 0, y: 0, z: 0 };
    return { motion: [e.x * speed, e.z * speed, -e.y * speed], center: [-seed.x, -seed.z, seed.y] };
  });
}

/** What the map needs to show a world before nations are built on it. */
export interface TerrainData {
  fileName: string;
  name: string;
  width: number;
  height: number;
  radiusKm: number;
  axialTilt: number;
  dayHours: number;
  averageTemp: number;
  wetness: number;
  calendar: TwcCalendar;
  year: number;
  steps: PipelineStep[];
  /** Kilometres above sea level. Row 0 is the south pole, as in every grid here. */
  heightKm: Float32Array<ArrayBuffer>;
  plateId: Uint8Array<ArrayBuffer> | null;
  plates: Plate[];
  /** Yearly mean temperature in °C and yearly rain in mm, when TWC's climate step was run. */
  tempC: Float32Array<ArrayBuffer> | null;
  rainMm: Float32Array<ArrayBuffer> | null;
  /** TWC's climate class, 0 to 32. */
  climate: Uint8Array<ArrayBuffer> | null;
  /** Percent of the ground under trees, percent bare, and TWC's soil class. 255 at sea. */
  trees: Uint8Array<ArrayBuffer> | null;
  bare: Uint8Array<ArrayBuffer> | null;
  soil: Uint8Array<ArrayBuffer> | null;
}

export type Progress = (percent: number, message: string) => void;

export async function loadTerrain(file: TwcFile, progress: Progress = () => {}): Promise<TerrainData> {
  const { project } = file;
  progress(10, 'Reading the land');
  const heightKm = await file.grid(file.layer('erosion', 'landscape'), 'heightMap');
  if (!(heightKm instanceof Float32Array)) {
    throw new Error('This world has no land yet. In TWC, run the Shapes & Tectonics step, then save again.');
  }

  progress(40, 'Reading the tectonic plates');
  const tectonics = file.layer('smartTectonics', 'tectonics');
  const plateId = await file.grid(tectonics, 'plateIdBuffer');
  const { plates, plateSeeds } = await file.values(tectonics, ['plates', 'plateSeeds']);

  progress(45, 'Reading the climate');
  const bytes = async (type: string, name: string) => {
    const grid = await file.grid(file.layer(type), name);
    return grid instanceof Uint8Array ? grid : null;
  };
  const floats = async (type: string, name: string) => {
    const grid = await file.grid(file.layer(type), name);
    return grid instanceof Float32Array ? grid : null;
  };

  return {
    fileName: file.name,
    name: project.worldName,
    width: file.width,
    height: file.height,
    radiusKm: project.planetDiameter / 2,
    axialTilt: project.axialTilt,
    dayHours: project.windsSettings?.dayHours ?? 24,
    averageTemp: project.averageTemperature,
    wetness: project.globalWetness,
    calendar: project.calendar,
    year: project.liveYear,
    steps: pipelineSteps(file),
    heightKm,
    plateId: plateId ? Uint8Array.from(plateId) : null,
    plates: readPlates(plates, plateSeeds),
    tempC: await floats('climate', 'annualTemperatureMap'),
    rainMm: await floats('climate', 'annualPrecipitationMap'),
    climate: await bytes('climate', 'climateMap'),
    trees: await bytes('vegetation', 'treeCover'),
    bare: await bytes('vegetation', 'bareCover'),
    soil: await bytes('soils', 'soilMap'),
  };
}
