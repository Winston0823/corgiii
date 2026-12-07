import type { Page } from '@playwright/test';

/** The park is the default level since P6; lab-fixture specs select the physics lab. */
export const useLab = (page: Page) =>
  page.addInitScript(() => localStorage.setItem('corgi-skate:settings', JSON.stringify({ version: 2, level: 'lab' })));
