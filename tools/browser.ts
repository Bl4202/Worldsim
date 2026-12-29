/** Opens the running game in Chrome for automatic checks. */
import { chromium, type Browser, type Page } from 'playwright-core';

export interface GameWindow {
  page: Page;
  /** Every error and warning the page printed. */
  problems: string[];
}

export interface GameBrowser {
  browser: Browser;
  /** Opens a window. A sharpness of 2 draws like a Retina screen, 1 is faster. */
  open(size?: { width: number; height: number }, sharpness?: number): Promise<GameWindow>;
}

export async function launch(url = 'http://localhost:5180'): Promise<GameBrowser> {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  return {
    browser,
    async open(size = { width: 1470, height: 860 }, sharpness = 2) {
      const page = await browser.newPage({ viewport: size, deviceScaleFactor: sharpness });
      const problems: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
      });
      page.on('pageerror', (e) => problems.push(`crash: ${e.message}`));
      await page.goto(url);
      return { page, problems };
    },
  };
}

/** Picks a world on the start screen and waits until the map is drawn. */
export async function openWorld(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: new RegExp(`^${name}\\b`) }).click({ timeout: 15_000 });
  await page.locator('.scale').waitFor({ timeout: 45_000 });
  await page.waitForTimeout(400);
}
