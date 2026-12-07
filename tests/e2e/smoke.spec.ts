import { expect, test } from '@playwright/test';
import { useLab } from './useLab';

/**
 * Browser smoke test. Headless Chromium renders WebGL via SwiftShader (software), so this
 * proves the page, loading, runtime and input wiring work; it is NOT a GPU visual or
 * performance test (spec §13).
 */
test('landing -> play -> lab loads, skating responds to keyboard, no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await useLab(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /corgi/i })).toBeVisible();
  await page.screenshot({ path: 'test-results/landing.png' });
  await page.getByRole('button', { name: 'Play' }).click();
  await page.waitForFunction(() => !!(window as any).__corgi, null, { timeout: 30_000 });
  await expect(page.locator('.hud .speed')).toBeVisible({ timeout: 15_000 });
  const tick0 = await page.evaluate(() => (window as any).__corgi.simulation.tick);
  await page.locator('canvas').focus();
  await page.keyboard.down('KeyW');
  // Wait on simulation time, not wall time: software WebGL is slow and the fixed-step clock
  // caps catch-up (spec §4), so 2.5 s of wall time is not 2.5 s of simulation.
  await page.waitForFunction((t0) => (window as any).__corgi.simulation.tick > t0 + 150, tick0, { timeout: 60_000 });
  await page.keyboard.up('KeyW');
  const s = await page.evaluate(() => {
    const sim = (window as any).__corgi.simulation;
    return { tick: sim.tick, z: sim.board.com.z, speed: sim.board.velKin.length(), state: sim.board.state };
  });
  console.log('[e2e]', JSON.stringify({ tick0, ...s }));
  expect(s.tick).toBeGreaterThan(tick0);
  expect(s.z).toBeGreaterThan(1);
  expect(s.speed).toBeGreaterThan(1);
  await page.keyboard.press('Backquote');
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/lab-debug.png' });
  expect(errors).toEqual([]);
});
