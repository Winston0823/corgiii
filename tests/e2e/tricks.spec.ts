import { test } from '@playwright/test';
import { useLab } from './useLab';

/** Visual captures of P2 states (software WebGL; for eyeballing, not pixel tests). */
test('trick views', async ({ page }) => {
  await useLab(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Play' }).click();
  await page.waitForFunction(() => !!(window as any).__corgi, null, { timeout: 30_000 });
  const place = (pos: number[], fwd: number[], vel: number[]) =>
    page.evaluate(([pos, fwd, vel]) => {
      const g = (window as any).__corgi;
      const V = g.simulation.board.com.constructor;
      g.simulation.board.place(new V(...pos), new V(0, 1, 0), new V(...fwd), new V(...vel));
    }, [pos, fwd, vel]);
  await page.locator('canvas').focus();
  // grind on the curved rail
  await place([2.0, 0.6, -10], [1, 0, 0], [5, 0, 0]);
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/trick-grind.png' });
  // kickflip from a launch
  await place([-30, 0, 0], [1, 0, 0], [6, 0, 0]);
  await page.waitForTimeout(400);
  await page.keyboard.down('Space');
  await page.waitForTimeout(250);
  await page.keyboard.up('Space');
  await page.waitForTimeout(60);
  await page.keyboard.down('KeyF');
  await page.keyboard.press('KeyA');
  await page.waitForTimeout(170);
  await page.screenshot({ path: 'test-results/trick-kickflip.png' });
  await page.keyboard.up('KeyF');
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'test-results/trick-feed.png' });
});
