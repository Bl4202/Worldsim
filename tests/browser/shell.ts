/** Uses the map and its panels like a player would. Needs the game running: npm run dev, then npm run play-test */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeTestWorld } from '../../tools/makeTestWorld.ts';
import { launch, type GameWindow } from '../../tools/browser.ts';

const folder = mkdtempSync(join(tmpdir(), 'worldsim-browser-'));
const [full, bare, broken] = ['Tiny.twc', 'Bare.twc', 'Broken.twc'].map((name) => join(folder, name));
const world = await makeTestWorld({ width: 512, seed: 3, nations: 10 });
writeFileSync(full, world);
writeFileSync(broken, world.slice(0, world.length / 2));
writeFileSync(bare, await makeTestWorld({ width: 512, seed: 3 }));

const MODES = ['States', 'Camps', 'Alliances', 'Relations', 'Government', 'Population', 'Wealth', 'Industry', 'Resources', 'Terrain', 'Natural', 'Elevation', 'Plates', 'Political'];
/** Width of the drawer over the left of the map. */
const DRAWER = 330;

type Player = ReturnType<typeof helpers>;
type Check = [name: string, run: (g: Player) => Promise<void>];

function helpers({ page, problems }: GameWindow) {
  const canvas = page.locator('.stage canvas:not(.armies)');
  const text = async (selector: string) => (await page.locator(selector).first().textContent()) ?? '';
  return {
    page,
    problems,
    canvas,
    text,
    open: async (file: string) => {
      await page.locator('input[type=file]').setInputFiles(file);
      await page.locator('.scale').waitFor({ timeout: 25_000 });
      await page.waitForTimeout(200);
    },
    slider: async (label: RegExp) => Number(await page.getByRole('slider', { name: label }).inputValue()),
    /** Middle of the map, or of the part that an open drawer leaves free. */
    middle: async (covered = 0) => {
      const box = (await canvas.boundingBox())!;
      return { x: box.x + (box.width + covered) / 2, y: box.y + box.height / 2 };
    },
    press: (name: string) => page.getByRole('button', { name, exact: true }).click(),
    search: async (name: string) => {
      await page.keyboard.press('/');
      await page.keyboard.type(name);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(1500);
    },
    /** Runs an action and makes sure the picture changed. */
    changes: async (name: string, action: () => Promise<void>) => {
      const before = await canvas.screenshot();
      await action();
      await page.waitForTimeout(250);
      assert.ok(!before.equals(await canvas.screenshot()), `${name} changed nothing`);
    },
  };
}

/** Each group plays in its own window, so they all run at the same time. */
const groups: Record<string, { file: string; checks: Check[] }> = {
  map: {
    file: full,
    checks: [
      ['dragging turns the globe', async ({ page, slider, middle }) => {
        const { x, y } = await middle();
        const before = await slider(/Centre longitude/);
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 90, y, { steps: 6 });
        await page.waitForTimeout(120);
        await page.mouse.up();
        await page.waitForTimeout(400);
        const turned = Math.abs((await slider(/Centre longitude/)) - before);
        assert.ok(turned > 5 && turned < 40, `turned by ${turned}°`);
      }],
      ['scrolling zooms, Home shows the whole world', async ({ page, text, middle }) => {
        const { x, y } = await middle();
        const before = await text('.scale');
        await page.mouse.move(x + 60, y - 40);
        for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -240);
        await page.waitForTimeout(700);
        assert.notEqual(await text('.scale'), before);
        await page.keyboard.press('Home');
        await page.waitForTimeout(1500);
        assert.equal(await text('.scale'), before);
      }],
      ['a click shows the state, a right click its nation, Escape neither', async ({ page, text, middle, search }) => {
        await search('old harbour');
        assert.equal(await text('.drawer h2'), 'Old Harbour');
        const { x, y } = await middle(DRAWER);
        await page.mouse.click(x, y);
        assert.match(await text('.drawer .title p'), /^\w+ of Old Harbour$/);
        assert.match(await text('.drawer'), /People.*Infrastructure.*Terrain.*Neighbours/);
        await page.mouse.click(x, y, { button: 'right' });
        assert.equal(await text('.drawer h2'), 'Old Harbour');
        assert.match(await text('.drawer'), /GovernmentKingdom.*Capital.*Largest cities.*States/);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.drawer-body').count(), 0);
      }],
      ['the pointer says what lies under it', async ({ page, text, middle }) => {
        const { x, y } = await middle();
        await page.mouse.move(x + 100, y + 5);
        await page.locator('.tooltip').waitFor();
        assert.ok((await text('.tooltip b')).length > 2);
        await page.keyboard.press('Home');
        await page.waitForTimeout(1500);
        const box = (await page.locator('.stage canvas:not(.armies)').boundingBox())!;
        await page.mouse.move(box.x + 60, box.y + 12);
        await page.waitForTimeout(200);
        assert.equal(await page.locator('.tooltip').count(), 0, 'the sky has a name');
      }],
      ['World Data pins a place', async ({ page, text, middle, press }) => {
        await press('World Data');
        const { x, y } = await middle(DRAWER);
        await page.mouse.click(x, y);
        await page.locator('.marks .pin').waitFor();
        const data = await text('.data');
        assert.match(data, /Latitude/);
        assert.match(data, /Height[−\d,]+ m/);
        assert.match(data, /Plate \d/);
        await page.getByPlaceholder(/Pin name/).fill('Camp');
        assert.equal(await text('.marks .pin text'), 'Camp');
        await press('Clear');
        assert.equal(await page.locator('.marks .pin').count(), 0);
        await press('World Data');
      }],
      ['the ruler measures between two clicks', async ({ page, text, middle, press }) => {
        await press('Ruler');
        const { x, y } = await middle();
        await page.mouse.click(x - 80, y);
        await page.mouse.click(x + 80, y + 30);
        assert.match((await text('.ruler-text')).trim(), /^[\d,]{3,}\s*km$/);
      }],
    ],
  },
  modes: {
    file: full,
    checks: [
      ['every button of the mode bar paints the map', async ({ changes, press }) => {
        for (const name of MODES) await changes(name, () => press(name));
      }],
    ],
  },
  layers: {
    file: full,
    checks: [
      ['every card in the Layers panel paints the map', async ({ page, changes, press }) => {
        await press('Layers');
        await page.locator('.layer .picture img').nth(MODES.length - 1).waitFor();
        assert.equal(await page.locator('.mode-bar').count(), 0);
        for (const name of MODES) {
          const card = page.locator('button.layer', { hasText: name });
          await changes(name, () => card.click());
          assert.equal(await card.getAttribute('aria-pressed'), 'true');
        }
      }],
      ['the resources map has a button for every raw material', async ({ page, changes, text }) => {
        await page.locator('button.layer', { hasText: 'Resources' }).click();
        assert.match(await text('.map-key'), /Steel mined per state/);
        const bar = page.getByRole('toolbar', { name: 'Raw materials' });
        assert.equal(await bar.getByRole('button').count(), 9);
        await changes('Coal', () => bar.getByRole('button', { name: 'Coal' }).click());
        assert.match(await text('.map-key'), /Coal mined per state/);
      }],
    ],
  },
  options: {
    file: full,
    checks: [
      ['overlays and guidelines switch', async ({ page, changes, press }) => {
        // Day and night show only at the slow speeds.
        await page.getByLabel('Speed').selectOption('1');
        await press('Layers');
        const switches = ['Hide Borders', 'Hide Names', 'Hide Rivers', 'Hide Relief shading', 'Show Plate boundaries', 'Hide Day and night', 'Equator', 'Tropics', 'Polar circles', 'Latitude and longitude grid'];
        for (const name of switches) await changes(name, () => press(name));
        await press('Nations');
        assert.equal(await page.locator('.overlays').count(), 0);
      }],
      ['the legend explains the map', async ({ text, press }) => {
        await press('Legend');
        assert.match(await text('.drawer'), /Border of a nation.*Capital/);
        await press('Terrain');
        assert.match(await text('.drawer'), /Plains\d+%.*Mountains\d+%/);
        await press('Political');
        await press('Close');
      }],
      ['every projection draws and keeps the middle', async ({ page, slider, canvas }) => {
        for (const projection of ['miller', 'equirectangular', 'equal-area', 'globe']) {
          const before = await slider(/Centre longitude/);
          await page.locator('.select select').selectOption(projection);
          await page.waitForTimeout(300);
          assert.ok(Math.abs((await slider(/Centre longitude/)) - before) < 1);
          assert.ok((await canvas.screenshot()).length > 40_000, `${projection} looks empty`);
        }
      }],
      ['Space runs and stops time, even right after using a menu', async ({ page, text }) => {
        const before = await text('.clock output');
        await page.keyboard.press('Space');
        await page.waitForTimeout(700);
        await page.keyboard.press('Space');
        // The clock settles on the hour that the simulation has reached.
        await page.waitForTimeout(150);
        const after = await text('.clock output');
        assert.notEqual(after, before);
        await page.waitForTimeout(200);
        assert.equal(await text('.clock output'), after);
      }],
      ['the season slider moves the sun but not the clock', async ({ page, text, changes, press }) => {
        await press('Layers');
        await press('Show Day and night');
        await press('Nations');
        const before = await text('.clock output');
        await changes('Another season', () => page.getByRole('slider', { name: /N: / }).fill('200'));
        assert.match(await text('.sliders'), /N: summer/i);
        assert.equal(await text('.clock output'), before);
        await press('Sun by the clock');
        assert.match(await text('.sliders'), /N: winter/i);
      }],
    ],
  },
  panels: {
    file: full,
    checks: [
      ['the list of nations sorts and filters', async ({ page }) => {
        const names = () => page.locator('.nation-list .name').allTextContents();
        const byPeople = await names();
        assert.equal(byPeople.length, 10);
        await page.getByLabel('Sort nations by').selectOption('name');
        assert.deepEqual(await names(), [...byPeople].sort((a, b) => a.localeCompare(b)));
        await page.getByLabel('Filter nations').fill('old h');
        assert.deepEqual(await names(), ['Old Harbour']);
        await page.getByLabel('Filter nations').fill('');
      }],
      ['a nation leads to its capital, states and neighbours', async ({ page, text }) => {
        await page.locator('.nation-list button').first().click();
        const nation = await text('.drawer h2');
        await page.locator('.drawer .facts .link').click();
        assert.match(await text('.drawer .title p'), new RegExp(`of ${nation}$`));
        await page.locator('.drawer .title p button').click();
        assert.equal(await text('.drawer h2'), nation);
        await page.locator('.drawer .rows button').first().click();
        assert.match(await text('.drawer .title p'), new RegExp(`of ${nation}$`));
        await page.locator('.drawer .chips button').first().click();
        assert.match(await text('.drawer .title p'), / of /);
        assert.equal(await page.locator('.nation-list .chosen').count(), 1);
      }],
      ['search finds cities and works without the mouse', async ({ page, text }) => {
        await page.keyboard.press('/');
        await page.keyboard.type('new name');
        assert.match(await text('#found li'), /New Name.*city in /);
        await page.keyboard.press('Enter');
        assert.match(await text('.drawer'), /Cities.*New Name/);
        await page.keyboard.press('/');
        await page.keyboard.type('o');
        await page.keyboard.press('ArrowDown');
        assert.equal(await page.locator('#found li').nth(1).getAttribute('aria-selected'), 'true');
        await page.keyboard.type('qqq');
        assert.match(await text('#found'), /Nothing in this world/);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#found').count(), 0);
      }],
      ['panels can be put away and stay away', async ({ page, open, press, canvas, text }) => {
        const width = async () => (await canvas.boundingBox())!.width;
        const before = await width();
        await press('Hide this panel');
        await page.getByTitle('Hide the sliders').click();
        assert.equal(await page.locator('aside.right').count(), 0);
        assert.ok((await width()) > before + 250, 'the map did not grow');
        await page.reload();
        await open(full);
        assert.equal(await page.locator('aside.right').count(), 0);
        assert.equal(await page.locator('.sliders').count(), 0);
        await press('Layers');
        assert.equal(await text('aside.right h2'), 'Layers');
        await press('Layers');
        assert.equal(await page.locator('aside.right').count(), 0);
        await press('Nations');
        assert.equal(await page.locator('.nation-list li').count(), 10);
      }],
      ['the finished map is saved for next time, but not while developing', async ({ page }) => {
        const [developing, saved] = await page.evaluate(async () => {
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open('worldsim', 1);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const count = !db.objectStoreNames.contains('worlds') ? 0 : await new Promise<number>((resolve) => {
            const request = db.transaction('worlds').objectStore('worlds').count();
            request.onsuccess = () => resolve(request.result);
          });
          return [!!document.querySelector('script[src*="@vite"]'), count] as const;
        });
        assert.equal(saved, developing ? 0 : 1);
      }],
    ],
  },
  game: {
    file: full,
    checks: [
      ['the world runs by itself and tells its history', async ({ page, text, press }) => {
        assert.match(await text('.clock output'), /^1 January, Year 1936/);
        assert.match(await text('.chip.mood'), /\d+%.*No wars/);
        await page.getByLabel('Speed').selectOption('2400');
        await page.keyboard.press('Space');
        await press('History');
        await page.getByLabel('Show small events, too').check();
        await page.locator('.history button').nth(3).waitFor({ timeout: 25_000 });
        await page.waitForTimeout(3000);
        await page.keyboard.press('Space');
        assert.match(await text('.history .label'), /^19\d\d$/);
        const year = Number((await text('.clock output')).match(/Year (\d+)/)![1]);
        assert.ok(Number(await text('.history .label')) <= year, 'news from the future');
        const all = await page.locator('.history button').count();
        await page.getByLabel('Kind of events').selectOption('diplomacy');
        assert.ok((await page.locator('.history button').count()) <= all);
        await page.getByLabel('Kind of events').selectOption('all');
        await page.locator('.history button').first().click();
        assert.equal(await page.locator('.drawer-body').count(), 1);
      }],
      ['a nation has a leader, camps, an army and opinions', async ({ page, text, press }) => {
        await press('Nations');
        await page.locator('.nation-list button').first().click();
        await page.locator('.opinions').waitFor();
        const page_ = await text('.drawer');
        assert.match(page_, /Politics.*years old.*Liberals\d+%.*Traditionalists\d+%.*Stability\d+%.*Support for war\d+%/);
        assert.match(page_, /Army\d+ divisions?, rank \d+.*Under arms.*Can be called up/);
        assert.match(page_, /Diplomacy.*Likes best.*Likes least/);
        await press('Show relations on the map');
        assert.match(await text('.map-key'), /What .+ thinks of others/);
        await press('Political');
      }],
      ['wars and alliances have their own page', async ({ page, text }) => {
        await page.locator('.chip.mood').click();
        assert.equal(await text('aside.right h2'), 'Wars');
        assert.match(await text('aside.right'), /World tension\d+%.*Wars.*Alliances/);
      }],
      ['day and night stay off at fast speeds, unless asked for', async ({ page, press, changes }) => {
        await press('Layers');
        const speed = page.getByLabel('Speed');
        await speed.selectOption('1');
        await page.waitForTimeout(250);
        await changes('A day a second', () => speed.selectOption('24').then(() => {}));
        await changes('Asking for it anyway', () => page.getByRole('checkbox', { name: /Show it anyway/ }).check());
        await changes('Leaving it off again', () => page.getByRole('checkbox', { name: /Show it anyway/ }).uncheck());
      }],
      ['armies are drawn and can be hidden', async ({ page, press }) => {
        const inked = () => page.evaluate(() => {
          const c = document.querySelector<HTMLCanvasElement>('canvas.armies')!;
          // Read from a copy, because Chrome warns about reading the same canvas often.
          const copy = Object.assign(document.createElement('canvas'), { width: c.width, height: c.height }).getContext('2d', { willReadFrequently: true })!;
          copy.drawImage(c, 0, 0);
          const { data } = copy.getImageData(0, 0, c.width, c.height);
          let n = 0;
          for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
          return n;
        });
        await page.keyboard.press('Escape');
        await press('Nations');
        await page.locator('.nation-list button').first().click();
        await page.waitForTimeout(1500);
        for (let i = 0; i < 4; i++) await page.getByTitle('Zoom in').click();
        await page.waitForTimeout(900);
        for (let i = 0; i < 3 && (await inked()) < 200; i++) { await page.getByTitle('Zoom out').click(); await page.waitForTimeout(700); }
        assert.ok((await inked()) > 200, 'no counters');
        await press('Layers');
        await press('Hide Armies and battles');
        await page.waitForTimeout(400);
        assert.equal(await inked(), 0);
      }],
    ],
  },
  files: {
    file: bare,
    checks: [
      ['a world without nations has only what it needs', async ({ page, text }) => {
        assert.equal(await text('aside.right h2'), 'Layers');
        await page.locator('.layer .picture img').first().waitFor();
        assert.deepEqual(await page.locator('.layer .name').allTextContents(), ['Natural', 'Elevation', 'Plates']);
        assert.equal(await page.locator('.search, .mode-bar').count(), 0);
        assert.deepEqual(await page.locator('.pulls button').allTextContents(), ['Legend', 'World Data', 'Layers']);
      }],
      ['the world tab flies to the highest point', async ({ page, text }) => {
        await page.locator('.tab button', { hasText: 'World' }).click();
        assert.match(await text('.menu'), /Diameter12,742 km/);
        await page.locator('.facts .link').first().click();
        await page.waitForTimeout(1600);
        assert.equal(await page.locator('.menu').count(), 0);
        assert.match(await text('.scale'), /^(100|200) km$/);
      }],
      ['the contents tab explains what is missing', async ({ page, text }) => {
        assert.match(await text('.chip'), /no nations yet/);
        await page.locator('.chip.warn').click();
        assert.match(await text('.menu'), /Borders.*Names, Wealth & Cities.*run the unticked/);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.menu').count(), 0);
      }],
      ['the map is saved as a picture', async ({ page }) => {
        const download = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Export' }).click();
        assert.equal((await download).suggestedFilename(), 'Test World 3.png');
      }],
      ['a broken file is explained and the open world stays', async ({ page, text }) => {
        await page.getByRole('button', { name: 'Load' }).click();
        await page.locator('input[type=file]').setInputFiles(broken);
        await page.getByRole('alert').waitFor();
        assert.match(await text('[role=alert]'), /incomplete/);
        await page.getByRole('button', { name: 'Back to the map' }).click();
        assert.equal(await page.locator('.window').count(), 0);
        assert.equal(await page.locator('.stage canvas').count(), 2);
      }],
      ['another world replaces the open one', async ({ page, open, text }) => {
        await page.getByRole('button', { name: 'Load' }).click();
        await open(full);
        await page.locator('.nation-list li').first().waitFor();
        assert.equal(await page.locator('.chip.warn').count(), 0);
        assert.match(await text('.clock output'), /Year 1936/);
      }],
    ],
  },
};

const { browser, open } = await launch(process.argv[2]);
await Promise.all(Object.entries(groups).map(async ([group, { file, checks }]) => {
  const game = await open(undefined, 1);
  game.page.setDefaultTimeout(6_000);
  const player = helpers(game);
  const lines: string[] = [];
  const began = performance.now();
  const run = async (name: string, action: () => Promise<void>) => {
    try {
      await action();
      lines.push(`ok    ${group}: ${name}`);
    } catch (error) {
      lines.push(`FAIL  ${group}: ${name}: ${(error as Error).message.split('\n').slice(0, 9).join(' ')}`);
      process.exitCode = 1;
    }
  };
  await run('opens a file from the computer', () => player.open(file));
  for (const [name, action] of checks) await run(name, () => action(player));
  await run('no errors or warnings in the console', async () => assert.deepEqual(game.problems, []));
  console.log(`${lines.join('\n')}\n      ${group} took ${((performance.now() - began) / 1000).toFixed(1)} s`);
}));
await browser.close();
rmSync(folder, { recursive: true });
