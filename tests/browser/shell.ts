/** Uses the map and its panels like a player would. Needs the game running: npm run dev, then npm run play-test */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { makeTestWorld } from '../../tools/makeTestWorld.ts';
import { launch, type GameWindow } from '../../tools/browser.ts';

const folder = mkdtempSync(join(tmpdir(), 'worldsim-browser-'));
const good = join(folder, 'Tiny.twc');
const broken = join(folder, 'Broken.twc');
const world = await makeTestWorld({ width: 512, seed: 3 });
writeFileSync(good, world);
writeFileSync(broken, world.slice(0, world.length / 2));

type Check = [name: string, run: (g: ReturnType<typeof helpers>) => Promise<void>];

function helpers({ page, problems }: GameWindow) {
  const canvas = page.locator('.stage canvas');
  return {
    page,
    problems,
    canvas,
    text: async (selector: string) => (await page.locator(selector).first().textContent()) ?? '',
    slider: async (label: RegExp) => Number(await page.getByRole('slider', { name: label }).inputValue()),
    middle: async () => {
      const box = (await canvas.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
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

const openTiny = async (page: Page) => {
  await page.locator('input[type=file]').setInputFiles(good);
  await page.locator('.layer .picture img').first().waitFor({ timeout: 20_000 });
};

/** Each group plays in its own window, so they all run at the same time. */
const groups: Record<string, Check[]> = {
  map: [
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
    ['a click pins a place and shows its data', async ({ page, text, middle }) => {
      const { x, y } = await middle();
      await page.mouse.click(x, y);
      await page.locator('.marks .pin').waitFor();
      const data = await text('.data');
      assert.match(data, /Latitude/);
      assert.match(data, /Height[−\d,]+ m/);
      assert.match(data, /Plate \d/);
      await page.getByPlaceholder(/Pin name/).fill('Camp');
      assert.equal(await text('.marks .pin text'), 'Camp');
      await page.getByRole('button', { name: 'Clear' }).click();
      assert.equal(await page.locator('.marks .pin').count(), 0);
      await page.locator('.pulls button', { hasText: 'World Data' }).click();
    }],
    ['the ruler measures between two clicks', async ({ page, text, middle }) => {
      await page.getByRole('button', { name: 'Ruler' }).click();
      const { x, y } = await middle();
      await page.mouse.click(x - 80, y);
      await page.mouse.click(x + 80, y + 30);
      assert.match((await text('.ruler-text')).trim(), /^[\d,]{3,}\s*km$/);
    }],
  ],
  panels: [
    ['map modes switch', async ({ page, changes }) => {
      for (const mode of [/Elevation/, /Tectonic/, /Natural/]) {
        const card = page.locator('button.layer', { hasText: mode });
        await changes(String(mode), () => card.click());
        assert.equal(await card.getAttribute('aria-pressed'), 'true');
      }
    }],
    ['overlays and guidelines switch', async ({ page, changes }) => {
      for (const name of ['Show Plate Boundaries', 'Hide Day and Night', 'Hide Relief Shading', 'Equator', 'Tropics', 'Polar circles', 'Latitude and longitude grid']) {
        await changes(name, () => page.getByRole('button', { name, exact: true }).click());
      }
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
      const after = await text('.clock output');
      assert.notEqual(after, before);
      await page.waitForTimeout(200);
      assert.equal(await text('.clock output'), after);
      await page.getByRole('slider', { name: /N: / }).fill('200');
      assert.match(await text('.clock output'), /20 July/);
    }],
  ],
  files: [
    ['the world tab flies to the highest point', async ({ page, text }) => {
      await page.locator('.tab button', { hasText: 'World' }).click();
      assert.match(await text('.menu'), /Diameter12,742 km/);
      await page.locator('.facts .link').first().click();
      await page.waitForTimeout(1600);
      assert.equal(await page.locator('.menu').count(), 0);
      assert.match(await text('.scale'), /^(100|200) km$/);
    }],
    ['the political tab explains what is missing', async ({ page, text }) => {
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
      assert.equal(await page.locator('.stage canvas').count(), 1);
    }],
  ],
};

const { browser, open } = await launch(process.argv[2]);
await Promise.all(Object.entries(groups).map(async ([group, checks]) => {
  const game = await open();
  game.page.setDefaultTimeout(6_000);
  const lines: string[] = [];
  const run = async (name: string, action: () => Promise<void>) => {
    try {
      await action();
      lines.push(`ok    ${group}: ${name}`);
    } catch (error) {
      lines.push(`FAIL  ${group}: ${name}: ${(error as Error).message.split('\n').slice(0, 3).join(' ')}`);
      process.exitCode = 1;
    }
  };
  await run('opens a file from the computer', () => openTiny(game.page));
  for (const [name, action] of checks) await run(name, () => action(helpers(game)));
  await run('no errors or warnings in the console', async () => assert.deepEqual(game.problems, []));
  console.log(lines.join('\n'));
}));
await browser.close();
rmSync(folder, { recursive: true });
