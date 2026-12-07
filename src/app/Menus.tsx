import { useEffect, useState, useSyncExternalStore } from 'react';
import { settingsStore } from './settingsStore';
import { keyName, padPrompts } from './keyNames';
import { actionLabels, REMAPPABLE, type Action } from '../game/input/actions';
import { keysFor, rebind, defaultSettings, type Settings } from '../game/core/Settings';
import type { Game } from '../game/Game';

export function useSettings(): Settings {
  return useSyncExternalStore((fn) => settingsStore.subscribe(fn), () => settingsStore.get());
}

/** Context rules shown in the guide so conflicts are explicit (spec §6). */
const COMBOS: Array<[string, string]> = [
  ['Flip + A / D (air)', 'kickflip / heelflip'],
  ['Flip + W / S (air)', 'shove-it'],
  ['Manual + W / S', 'nose / tail manual, then W/S to balance'],
  ['Shift, release on a ramp', 'pump for speed (none on flat ground)'],
  ['Hold Space, release', 'ollie (longer crouch = higher)'],
  ['Mouse drag', 'look around; it eases back behind you'],
];
const PAD_COMBOS: Array<[string, string]> = [
  ['RT + L-stick ← / →', 'kickflip / heelflip (air)'],
  ['RT + L-stick ↑ / ↓', 'shove-it (air)'],
  ['D-pad ↓ + L-stick ↑ / ↓', 'nose / tail manual and balance'],
  ['R-stick (gesture mode)', 'pull down to crouch, flick up to ollie, through a side to flip'],
];

export function ControlsGuide({ device }: { device: 'keyboard' | 'gamepad' }) {
  const s = useSettings();
  const rows = REMAPPABLE.map((a) => [device === 'gamepad' ? padPrompts[a] ?? '—' : keysFor(s, a).map(keyName).join(' / ') || '—', actionLabels[a]]);
  return (
    <div className="guide">
      <ul className="keys">
        {rows.map(([k, v]) => (
          <li key={v}><kbd>{k}</kbd><span>{v}</span></li>
        ))}
      </ul>
      <h3>Combos</h3>
      <ul className="keys">
        {(device === 'gamepad' ? PAD_COMBOS : COMBOS).map(([k, v]) => (
          <li key={k}><kbd className="wide">{k}</kbd><span>{v}</span></li>
        ))}
      </ul>
    </div>
  );
}

function Rebinder({ game }: { game: Game | null }) {
  const s = useSettings();
  const [waiting, setWaiting] = useState<{ action: Action; replace?: string } | null>(null);
  useEffect(() => {
    if (!waiting || !game) return;
    game.captureNextKey((code) => {
      if (code !== 'Escape') settingsStore.set(rebind(settingsStore.get(), waiting.action, code, waiting.replace));
      setWaiting(null);
    });
  }, [waiting, game]);
  return (
    <div className="rebind">
      {REMAPPABLE.map((a) => {
        const keys = keysFor(s, a);
        return (
          <div className="row" key={a}>
            <span>{actionLabels[a]}</span>
            <span className="binds">
              {keys.map((k) => (
                <button key={k} className="sticker chip" onClick={() => setWaiting({ action: a, replace: k })} aria-label={`Rebind ${actionLabels[a]} (${keyName(k)})`}>
                  {waiting?.action === a && waiting.replace === k ? 'press a key…' : keyName(k)}
                </button>
              ))}
              <button className="sticker chip add" onClick={() => setWaiting({ action: a })} aria-label={`Add key for ${actionLabels[a]}`}>
                {waiting?.action === a && !waiting.replace ? 'press a key…' : '+'}
              </button>
            </span>
          </div>
        );
      })}
      <p className="note">A key can only do one thing: binding it here removes it from its old action. Esc cancels.</p>
      <button className="sticker chip" onClick={() => settingsStore.update({ keyBindings: defaultSettings().keyBindings })}>Reset keys to default</button>
    </div>
  );
}

export function SettingsPanel({ game }: { game: Game | null }) {
  const s = useSettings();
  const set = (patch: Partial<Settings>) => settingsStore.update(patch);
  const [tab, setTab] = useState<'play' | 'keys'>('play');
  return (
    <div className="settings">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'play'} className={`sticker chip ${tab === 'play' ? 'on' : ''}`} onClick={() => setTab('play')}>Gameplay & camera</button>
        <button role="tab" aria-selected={tab === 'keys'} className={`sticker chip ${tab === 'keys' ? 'on' : ''}`} onClick={() => setTab('keys')}>Keys</button>
      </div>
      {tab === 'keys' ? (
        <Rebinder game={game} />
      ) : (
        <div className="form">
          <Choice label="Assist" value={s.assist} options={[['flow', 'Flow (forgiving)'], ['precision', 'Precision']]} onChange={(v) => set({ assist: v })} />
          <Choice label="Pump crouch" value={s.pumpMode} options={[['hold', 'Hold'], ['toggle', 'Toggle']]} onChange={(v) => set({ pumpMode: v })} />
          <Choice label="Right stick" value={s.rightStick} options={[['camera', 'Camera'], ['gestures', 'Flick tricks']]} onChange={(v) => set({ rightStick: v })} />
          <Choice label="Camera" value={s.cameraProfile} options={[['skate', 'Skate'], ['platforming', 'Wide']]} onChange={(v) => set({ cameraProfile: v })} />
          <Slider label="Field of view" min={55} max={75} step={1} value={s.fov} fmt={(v) => `${v}°`} onChange={(v) => set({ fov: v })} />
          <Slider label="Mouse sensitivity" min={0.2} max={3} step={0.1} value={s.mouseSensitivity} fmt={(v) => v.toFixed(1)} onChange={(v) => set({ mouseSensitivity: v })} />
          <Slider label="Stick sensitivity" min={0.2} max={3} step={0.1} value={s.stickSensitivity} fmt={(v) => v.toFixed(1)} onChange={(v) => set({ stickSensitivity: v })} />
          <Toggle label="Invert camera Y" value={s.invertY} onChange={(v) => set({ invertY: v })} />
          <Toggle label="Reduced motion" value={s.reducedMotion} onChange={(v) => set({ reducedMotion: v })} />
          <Toggle label="Show speed" value={s.showSpeed} onChange={(v) => set({ showSpeed: v })} />
          <Choice label="Look (on next load)" value={s.look} options={[['painterly', 'Painterly'], ['graybox', 'Graybox lab']]} onChange={(v) => set({ look: v })} />
          <Choice label="Level (on next load)" value={s.level} options={[['park', 'Blossom Gardens park'], ['lab', 'Physics lab']]} onChange={(v) => set({ level: v })} />
          <Choice label="Quality (on next load)" value={s.quality} options={[['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]} onChange={(v) => set({ quality: v })} />
          {!settingsStore.persistent && <p className="note">Settings can’t be saved in this browser (storage blocked); they last until you close the tab.</p>}
        </div>
      )}
    </div>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <fieldset className="field">
      <legend>{label}</legend>
      <div className="seg">
        {options.map(([v, l]) => (
          <button key={v} className={`sticker chip ${v === value ? 'on' : ''}`} aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>
        ))}
      </div>
    </fieldset>
  );
}

function Slider({ label, min, max, step, value, fmt, onChange }: { label: string; min: number; max: number; step: number; value: number; fmt: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <label className="field slider">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <output>{fmt(value)}</output>
    </label>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="field toggle">
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function PauseMenu({ game, device, onQuit }: { game: Game; device: 'keyboard' | 'gamepad'; onQuit: () => void }) {
  const [view, setView] = useState<'main' | 'settings' | 'controls'>('main');
  return (
    <div className="screen pause" role="dialog" aria-modal="true" aria-label="Paused">
      <div className="sticker card menu">
        {view === 'main' && (
          <>
            <h2>Paused</h2>
            <div className="menu-buttons">
              <button className="sticker btn" autoFocus onClick={() => game.resume()}>Resume</button>
              <button className="sticker btn alt" onClick={() => setView('controls')}>Controls</button>
              <button className="sticker btn alt" onClick={() => setView('settings')}>Settings</button>
              <button className="sticker btn alt" onClick={() => { game.resetRider(); game.resume(); }}>Reset to spot</button>
              <button className="sticker btn alt" onClick={() => { game.nextSpawn(); game.resume(); }}>Next spot</button>
              {game.hasCourse && <button className="sticker btn alt" onClick={() => { game.goToCourse(); game.resume(); }}>Sky Garden course</button>}
              <button className="sticker btn alt" onClick={onQuit}>Quit to title</button>
            </div>
          </>
        )}
        {view !== 'main' && (
          <>
            <div className="menu-head">
              <button className="sticker chip" onClick={() => setView('main')}>← Back</button>
              <h2>{view === 'settings' ? 'Settings' : 'Controls'}</h2>
            </div>
            {view === 'settings' ? <SettingsPanel game={game} /> : <ControlsGuide device={device} />}
          </>
        )}
      </div>
    </div>
  );
}
