import { expect, test } from '@playwright/test';
import { useLab } from './useLab';

test('Esc pauses (clock stops), menu works, rebinding ollie to J pops the board', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await useLab(page);
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.getByRole('button', { name: 'Play' }).click();
  await page.waitForFunction(() => !!(window as any).__corgi, null, { timeout: 30_000 });
  await page.locator('canvas').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  const t0 = await page.evaluate(() => (window as any).__corgi.simulation.tick);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (window as any).__corgi.simulation.tick)).toBe(t0);
  await page.screenshot({ path: 'test-results/pause-1280.png' });

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('tab', { name: 'Keys' }).click();
  await page.getByRole('button', { name: /Rebind Ollie.*Space/ }).click();
  await page.keyboard.press('KeyJ');
  await expect(page.getByRole('button', { name: /Rebind Ollie.*J\)/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/settings-keys-1280.png' });
  await page.getByRole('button', { name: '← Back' }).click();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeHidden();

  await page.locator('canvas').focus();
  const pops = await page.evaluate(() => {
    const g = (window as any).__corgi;
    (window as any).__pops = 0;
    g.simulation.events.on('Takeoff', (e: any) => e.reason === 'pop' && (window as any).__pops++);
    return 0;
  });
  await page.keyboard.down('KeyJ');
  await page.waitForTimeout(150);
  await page.keyboard.up('KeyJ');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).__pops)).toBe(pops + 1);
  // settings persisted
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('corgi-skate:settings') || '{}').keyBindings?.KeyJ);
  expect(saved).toBe('ollie');
  expect(errors).toEqual([]);
});

test('menus are readable at 1920x1080 too', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await useLab(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.screenshot({ path: 'test-results/landing-settings-1080.png' });
});
