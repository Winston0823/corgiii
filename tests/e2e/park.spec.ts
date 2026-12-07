import { expect, test } from '@playwright/test';

/** P6: the default level is the park; views for the report, course start from the pause menu, draw stats. */
const views: Array<{ name: string; pos: [number, number, number]; fwd: [number, number, number] }> = [
  { name: 'plaza', pos: [0, 0, -2], fwd: [0, 0, 1] },
  { name: 'pool', pos: [0, 0, 31], fwd: [0, 0, -1] },
  { name: 'street', pos: [0, 0, -8], fwd: [0, 0, -1] },
  { name: 'snake', pos: [-46, 4, -14], fwd: [0, 0, -1] },
  { name: 'sky-garden', pos: [52.5, 1.2, 7], fwd: [0, 0, -1] },
];

test('park loads by default, views render, course starts from the pause menu', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.getByRole('button', { name: 'Play' }).click();
  await page.waitForFunction(() => !!(window as any).__corgi, null, { timeout: 45_000 });
  expect(await page.evaluate(() => (window as any).__corgi.hasCourse)).toBe(true);
  await page.waitForTimeout(1200);
  for (const v of views) {
    await page.evaluate((v) => {
      const g = (window as any).__corgi;
      const V = g.simulation.board.com.constructor;
      g.simulation.course?.abandon();
      g.simulation.board.place(new V(...v.pos), new V(0, 1, 0), new V(...v.fwd).normalize());
      g.cam.snap();
    }, v);
    await page.waitForTimeout(900);
    await page.screenshot({ path: `test-results/park-${v.name}.png` });
  }
  const info = await page.evaluate(() => {
    const r = (window as any).__corgi.renderer.renderer.info;
    return { calls: r.render.calls, triangles: r.render.triangles, programs: r.programs?.length, geometries: r.memory.geometries, textures: r.memory.textures };
  });
  console.log(`[metric] park render (sky garden view, software GL): ${JSON.stringify(info)}`);
  expect(info.calls).toBeLessThan(110); // includes the shadow pass

  // Pause -> "Sky Garden course" -> push up the start bank: the course timer appears.
  await page.locator('canvas').click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Sky Garden course' }).click();
  await page.keyboard.down('KeyW');
  await expect(page.locator('.course-timer')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.up('KeyW');
  await page.screenshot({ path: 'test-results/park-course-run.png' });
  expect(errors).toEqual([]);
});
