import { memo } from 'react';
import { useApp } from '../app/store.ts';
import { flownFlag, FLAG_HEIGHT, FLAG_WIDTH } from '../content/flags.ts';
import type { NationInfo } from '../mapbuild/gameWorld.ts';

export const Flag = memo(function Flag({ nation, width = 24 }: { nation: NationInfo; width?: number }) {
  const overlord = useApp((s) => {
    const n = s.live?.nations[s.game?.nations.indexOf(nation) ?? -1];
    return n ? s.game?.nations[n.overlord] : undefined;
  });
  return (
    <svg className="flag" width={width} height={(width * FLAG_HEIGHT) / FLAG_WIDTH} viewBox={`0 0 ${FLAG_WIDTH} ${FLAG_HEIGHT}`} aria-hidden="true">
      {flownFlag(nation, overlord).map(({ d, fill, at }, i) => <path key={i} d={d} fill={fill} transform={at && `translate(${at[0]} ${at[1]}) scale(${at[2]})`} />)}
    </svg>
  );
});
