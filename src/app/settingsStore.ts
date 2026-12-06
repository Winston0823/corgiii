import { SettingsStore } from '../game/core/Settings';

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/** One settings store for the website and the game (the game reads it, never React state). */
export const settingsStore = new SettingsStore(safeStorage(), !!reduced);
