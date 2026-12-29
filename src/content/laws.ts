/** Who has to serve. `share` is the part of the people that can be called up. */
export const CONSCRIPTION = [
  { name: 'Volunteers only', share: 0.008, stability: 0.03 },
  { name: 'Short service', share: 0.02, stability: 0 },
  { name: 'General draft', share: 0.045, stability: -0.02 },
  { name: 'Full draft', share: 0.09, stability: -0.06 },
  { name: 'Last reserves', share: 0.16, stability: -0.14 },
] as const;

/** What the factories work for. `consumer` is the part of the civilian factories that supplies the people. */
export const ECONOMY = [
  { name: 'Peace economy', consumer: 0.4, output: 0.8, warSupport: 0 },
  { name: 'Rearmament', consumer: 0.33, output: 0.95, warSupport: 0.25 },
  { name: 'War economy', consumer: 0.24, output: 1.12, warSupport: 0.4 },
  { name: 'Total war', consumer: 0.16, output: 1.25, warSupport: 0.55 },
] as const;

/** Political power that a new law costs. */
export const LAW_COST = 120;
