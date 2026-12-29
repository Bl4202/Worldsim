import { memo } from 'react';
import { designFlag, FLAG_HEIGHT, FLAG_WIDTH } from '../content/flags.ts';
import type { NationInfo } from '../mapbuild/gameWorld.ts';

export const Flag = memo(function Flag({ nation, width = 24 }: { nation: NationInfo; width?: number }) {
  return (
    <svg className="flag" width={width} height={(width * FLAG_HEIGHT) / FLAG_WIDTH} viewBox={`0 0 ${FLAG_WIDTH} ${FLAG_HEIGHT}`} aria-hidden="true">
      {designFlag(nation.name, nation.color, nation.government).map((shape, i) => <path key={i} {...shape} />)}
    </svg>
  );
});
