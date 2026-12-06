import { expect, test } from '@playwright/test';

/** Painterly benchmark: page loads, both halves render, no shader compile errors. */
test('look lab renders A/B without shader errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1600, height: 800 });
  await page.goto('/#bench');
  await page.waitForFunction(() => !!(window as any).__bench, null, { timeout: 30_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/bench-split.png' });
  await page.getByRole('button', { name: 'painterly' }).click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/bench-painterly.png' });
  const stats = await page.evaluate(() => (window as any).__bench.stats);
  console.log('[bench]', JSON.stringify(stats));
  expect(errors.filter((e) => !e.includes('GPU stall'))).toEqual([]);
});
