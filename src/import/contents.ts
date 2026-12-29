import type { TwcFile } from './twcReader.ts';

export interface PipelineStep {
  /** The step's name in TWC's Simple mode, so instructions match what the player sees there. */
  step: string;
  group: 'Geology' | 'Climate' | 'Political';
  gives: string;
  present: boolean;
  /** The game can build nations only when every required step is present. */
  required: boolean;
}

const STEPS: { step: string; group: PipelineStep['group']; gives: string; types: string[]; required: boolean }[] = [
  { step: 'Shapes & Tectonics', group: 'Geology', gives: 'Land, relief and plates', types: ['landscape'], required: true },
  { step: 'Rocks & Minerals', group: 'Geology', gives: 'Oil, steel and other resources', types: ['resources'], required: false },
  { step: 'Erosion', group: 'Geology', gives: 'Valleys and finer coasts', types: ['erosion'], required: false },
  { step: 'Full Climate', group: 'Climate', gives: 'Temperature, rain and seasons', types: ['climate'], required: false },
  { step: 'Rivers', group: 'Climate', gives: 'Rivers to defend and trade along', types: ['rivers'], required: false },
  { step: 'Vegetation & Soils', group: 'Climate', gives: 'Forests, deserts and farmland', types: ['vegetation'], required: false },
  { step: 'Borders', group: 'Political', gives: 'Countries and their regions', types: ['political_borders'], required: true },
  { step: 'Names, Wealth & Cities', group: 'Political', gives: 'Names, cities and rich or poor regions', types: ['labels', 'cities'], required: true },
];

/** Lists which parts of TWC's pipeline this project already has. */
export function pipelineSteps(file: TwcFile): PipelineStep[] {
  return STEPS.map(({ step, group, gives, types, required }) => ({
    step,
    group,
    gives,
    required,
    present:
      step === 'Shapes & Tectonics'
        ? file.layer('landscape', 'erosion') !== null
        : types.every((t) => file.layer(t) !== null),
  }));
}
