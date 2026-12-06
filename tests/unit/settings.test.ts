import { describe, expect, it } from 'vitest';
import { SettingsStore, SETTINGS_KEY, defaultSettings, keysFor, migrateSettings, rebind } from '../../src/game/core/Settings';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe('Settings', () => {
  it('defaults when nothing or garbage is stored', () => {
    expect(migrateSettings(null)).toEqual(defaultSettings());
    expect(migrateSettings('nope')).toEqual(defaultSettings());
    expect(migrateSettings({ version: 99 })).toEqual(defaultSettings());
  });

  it('migrates a v1 save (assist + sensitivity) and clamps values', () => {
    const s = migrateSettings({ version: 1, assist: 'precision', sensitivity: 9 });
    expect(s.version).toBe(2);
    expect(s.assist).toBe('precision');
    expect(s.mouseSensitivity).toBe(3);
  });

  it('validates v2 fields and drops unknown actions; pause stays reachable', () => {
    const s = migrateSettings({ ...defaultSettings(), fov: 500, quality: 'ultra', keyBindings: { KeyW: 'push', KeyA: 'left', KeyD: 'right', KeyS: 'brake', KeyZ: 'teleport' } });
    expect(s.fov).toBe(75);
    expect(s.quality).toBe('medium');
    expect(s.keyBindings.KeyZ).toBeUndefined();
    expect(s.keyBindings.Escape).toBe('pause');
  });

  it('rebinding a used key moves it (no duplicates); replace removes the old key', () => {
    let s = defaultSettings();
    s = rebind(s, 'ollie', 'KeyW'); // W was push
    expect(s.keyBindings.KeyW).toBe('ollie');
    expect(keysFor(s, 'push')).toEqual(['ArrowUp']);
    s = rebind(s, 'grind', 'KeyH', 'KeyG');
    expect(keysFor(s, 'grind')).toEqual(['KeyH']);
  });

  it('round-trips through storage and survives storage that throws', () => {
    const st = mem();
    const a = new SettingsStore(st);
    a.update({ fov: 70 });
    expect(JSON.parse(st.m.get(SETTINGS_KEY)!).fov).toBe(70);
    expect(new SettingsStore(st).get().fov).toBe(70);
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    const b = new SettingsStore(broken);
    b.update({ fov: 66 });
    expect(b.get().fov).toBe(66);
    expect(b.persistent).toBe(false);
  });
});
