import { defaultKeyBindings } from '../../config/controls';
import type { Action } from '../input/actions';
import type { GraphicsQuality } from '../../config/graphics';

/** Player settings, versioned and stored locally (spec §11: storage failure fallback). */
export interface Settings {
  version: 2;
  keyBindings: Record<string, Action>;
  assist: 'flow' | 'precision';
  /** Hold (default) or toggle for the pump crouch (spec §6 toggle/hold alternatives). */
  pumpMode: 'hold' | 'toggle';
  /** Right stick: camera orbit (default) or flick gestures. */
  rightStick: 'camera' | 'gestures';
  mouseSensitivity: number; // 0.2 .. 3
  stickSensitivity: number; // 0.2 .. 3
  invertY: boolean;
  fov: number; // 55 .. 75 (spec 55–65 default range, widened for comfort)
  cameraProfile: 'skate' | 'platforming';
  reducedMotion: boolean;
  quality: GraphicsQuality;
  /** Painterly look (default) or the metre-grid graybox for physics testing. */
  look: 'painterly' | 'graybox';
  /** Which level to load: the Blossom Gardens park (default) or the physics lab. */
  level: 'park' | 'lab';
  showSpeed: boolean;
}

export const SETTINGS_KEY = 'corgi-skate:settings';

export function defaultSettings(prefersReducedMotion = false): Settings {
  return {
    version: 2,
    keyBindings: { ...defaultKeyBindings },
    assist: 'flow',
    pumpMode: 'hold',
    rightStick: 'camera',
    mouseSensitivity: 1,
    stickSensitivity: 1,
    invertY: false,
    fov: 60,
    cameraProfile: 'skate',
    reducedMotion: prefersReducedMotion,
    quality: 'medium',
    look: 'painterly',
    level: 'park',
    showSpeed: true,
  };
}

const clampNum = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const oneOf = <T extends string>(v: unknown, opts: readonly T[], d: T): T => (opts.includes(v as T) ? (v as T) : d);

/**
 * Migrate/validate any stored value into current Settings. Unknown or invalid fields fall
 * back to defaults; unknown actions in bindings are dropped.
 *  v1 (P1 builds) had only { version: 1, assist?, sensitivity? }.
 */
export function migrateSettings(raw: unknown, prefersReducedMotion = false): Settings {
  const d = defaultSettings(prefersReducedMotion);
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  if (r.version === 1) {
    return { ...d, assist: oneOf(r.assist, ['flow', 'precision'] as const, d.assist), mouseSensitivity: clampNum(r.sensitivity, 0.2, 3, 1) };
  }
  if (r.version !== 2) return d;
  const kb: Record<string, Action> = {};
  if (r.keyBindings && typeof r.keyBindings === 'object') {
    for (const [code, a] of Object.entries(r.keyBindings as Record<string, unknown>)) {
      if (typeof a === 'string' && Object.values(defaultKeyBindings).includes(a as Action)) kb[code] = a as Action;
    }
  }
  // Pause must stay reachable even if a save dropped it.
  if (!Object.values(kb).includes('pause')) kb.Escape = 'pause';
  return {
    version: 2,
    keyBindings: Object.keys(kb).length > 3 ? kb : d.keyBindings,
    assist: oneOf(r.assist, ['flow', 'precision'] as const, d.assist),
    pumpMode: oneOf(r.pumpMode, ['hold', 'toggle'] as const, d.pumpMode),
    rightStick: oneOf(r.rightStick, ['camera', 'gestures'] as const, d.rightStick),
    mouseSensitivity: clampNum(r.mouseSensitivity, 0.2, 3, d.mouseSensitivity),
    stickSensitivity: clampNum(r.stickSensitivity, 0.2, 3, d.stickSensitivity),
    invertY: typeof r.invertY === 'boolean' ? r.invertY : d.invertY,
    fov: clampNum(r.fov, 55, 75, d.fov),
    cameraProfile: oneOf(r.cameraProfile, ['skate', 'platforming'] as const, d.cameraProfile),
    reducedMotion: typeof r.reducedMotion === 'boolean' ? r.reducedMotion : d.reducedMotion,
    quality: oneOf(r.quality, ['low', 'medium', 'high'] as const, d.quality),
    look: oneOf(r.look, ['painterly', 'graybox'] as const, d.look),
    level: oneOf(r.level, ['park', 'lab'] as const, d.level),
    showSpeed: typeof r.showSpeed === 'boolean' ? r.showSpeed : d.showSpeed,
  };
}

/** Rebind: assigning a key that is already used moves it (no duplicate bindings). */
export function rebind(s: Settings, action: Action, code: string, replaceCode?: string): Settings {
  const kb = { ...s.keyBindings };
  if (replaceCode) delete kb[replaceCode];
  kb[code] = action;
  return { ...s, keyBindings: kb };
}

export function keysFor(s: Settings, action: Action): string[] {
  return Object.entries(s.keyBindings).filter(([, a]) => a === action).map(([k]) => k);
}

/** Load/save with a storage-failure fallback (private mode, blocked storage, quota). */
export class SettingsStore {
  private current: Settings;
  private listeners = new Set<(s: Settings) => void>();
  persistent = true;

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null, prefersReducedMotion = false) {
    let raw: unknown = null;
    try {
      const text = storage?.getItem(SETTINGS_KEY);
      raw = text ? JSON.parse(text) : null;
    } catch {
      this.persistent = false;
    }
    this.current = migrateSettings(raw, prefersReducedMotion);
  }

  get(): Settings {
    return this.current;
  }

  set(next: Settings): void {
    this.current = next;
    try {
      this.storage?.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      this.persistent = false;
    }
    for (const fn of this.listeners) fn(next);
  }

  update(patch: Partial<Settings>): void {
    this.set({ ...this.current, ...patch });
  }

  subscribe(fn: (s: Settings) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
