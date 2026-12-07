import { test } from '@playwright/test';
import { useLab } from './useLab';

/** Captures lab fixture views for the report (software WebGL; not a perf/visual-fidelity test). */
const views: Array<{ name: string; pos: [number, number, number]; fwd: [number, number, number]; vel: number; wait: number }> = [
  { name: 'quarter-pipe', pos: [0, 0, 20], fwd: [0, 0, 1], vel: 7.5, wait: 1500 },
  { name: 'halfpipe', pos: [12, 0, 6.5], fwd: [0.6, 0, 1], vel: 5, wait: 900 },
  { name: 'bowl', pos: [-26, 0, 30], fwd: [0, 0, 1], vel: 4, wait: 1200 },
  { name: 'banks', pos: [-10, 0, 0], fwd: [0, 0, 1], vel: 5, wait: 1600 },
];

test('lab views', async ({ page }) => {
  await useLab(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Play' }).click();
  await page.waitForFunction(() => !!(window as any).__corgi, null, { timeout: 30_000 });
  for (const v of views) {
    await page.evaluate((v) => {
      const g = (window as any).__corgi;
      const V = g.simulation.board.com.constructor;
      const f = new V(...v.fwd).normalize();
      g.simulation.board.place(new V(...v.pos), new V(0, 1, 0), f, f.clone().multiplyScalar(v.vel));
    }, v);
    await page.waitForTimeout(v.wait);
    await page.screenshot({ path: `test-results/view-${v.name}.png` });
  }
});
