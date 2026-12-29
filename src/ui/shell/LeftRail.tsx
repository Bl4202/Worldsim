import { getApp, setApp, toggleGuide, useApp } from '../../app/store.ts';
import type { GuideId } from '../../render/mapRenderer.ts';
import { Button, Section } from '../controls.tsx';
import type { IconName } from '../icons.tsx';

const GUIDES: { id: GuideId; icon: IconName; title: string }[] = [
  { id: 'equator', icon: 'equator', title: 'Equator' },
  { id: 'tropics', icon: 'tropics', title: 'Tropics' },
  { id: 'polar', icon: 'polar', title: 'Polar circles' },
  { id: 'grid', icon: 'grid', title: 'Latitude and longitude grid' },
];

async function savePicture() {
  const { map, world } = getApp();
  if (!map || !world) return;
  const url = URL.createObjectURL(await map.export());
  const link = document.createElement('a');
  link.href = url;
  link.download = `${world.name}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function LeftRail() {
  const tool = useApp((s) => s.tool);
  const guides = useApp((s) => s.guides);
  const ruler = useApp((s) => s.ruler);
  const hasNations = useApp((s) => !!s.world?.game);

  return (
    <aside className="left">
      <Section title="Tools" icon="cursor">
        <h4 className="label">Select · measure</h4>
        <div className="grid2">
          <Button icon="cursor" solid active={tool === 'inspect'} title={hasNations ? 'Click the map to look at its states and nations' : 'Click the map to pin a place and read its data'}
            onClick={() => setApp({ tool: 'inspect' })}>Inspect</Button>
          <Button icon="ruler" solid active={tool === 'ruler'} title="Click two places to measure the distance between them"
            onClick={() => setApp({ tool: 'ruler', ruler: [] })}>Ruler</Button>
        </div>
        {tool === 'ruler' && (
          <p className="hint">{ruler.length === 1 ? 'Now click the second place.' : 'Click two places to measure the shortest way between them.'}</p>
        )}
      </Section>
      <Section title="Guidelines" icon="globe">
        <div className="grid4">
          {GUIDES.map((g) => (
            <Button key={g.id} icon={g.icon} title={g.title} active={guides[g.id]} onClick={() => toggleGuide(g.id)} />
          ))}
        </div>
      </Section>
      <Section title="Moving around" icon="home">
        <dl className="keys">
          <dt>Drag</dt><dd>turn the world</dd>
          <dt>Scroll</dt><dd>zoom to the pointer</dd>
          <dt>W A S D</dt><dd>move</dd>
          <dt>Space</dt><dd>run or stop time</dd>
          <dt>Home</dt><dd>whole world</dd>
          {hasNations && <><dt>Click</dt><dd>look at a state</dd><dt>Right-click</dt><dd>look at its nation</dd></>}
        </dl>
      </Section>
      <div className="spacer" />
      <div className="grid3 file-buttons">
        <Button icon="folder" title="Open another world" onClick={() => setApp({ screen: 'start', error: null })}>Load</Button>
        <Button icon="picture" title="Save the current view as a picture" onClick={() => void savePicture()}>Export</Button>
        <Button icon="expand" title="Fill the screen" onClick={() => {
          if (document.fullscreenElement) void document.exitFullscreen();
          else void document.documentElement.requestFullscreen();
        }}>Full</Button>
      </div>
    </aside>
  );
}
