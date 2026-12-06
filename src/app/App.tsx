import { useEffect, useRef, useState } from 'react';
import type { Game, HudState } from '../game/Game';

type Phase = { kind: 'landing' } | { kind: 'loading'; pct: number; label: string } | { kind: 'playing' } | { kind: 'error'; message: string };

const CONTROLS: Array<[string, string]> = [
  ['W', 'push'],
  ['A / D', 'carve (air: drift)'],
  ['S', 'brake'],
  ['Space', 'hold to crouch, release to ollie'],
  ['Shift', 'crouch, release on a ramp to pump'],
  ['Q / E', 'spin in the air'],
  ['F + A / D', 'kickflip / heelflip'],
  ['F + W / S', 'shove-it'],
  ['G', 'grind (automatic in Flow)'],
  ['C + W / S', 'nose / tail manual, W/S balance'],
  ['R · 1 · `', 'reset · next spot · debug'],
];

export function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'landing' });
  return (
    <div className="app">
      {phase.kind === 'playing' || phase.kind === 'loading' ? (
        <GameHost
          onProgress={(pct, label) => setPhase((p) => (p.kind === 'playing' ? p : { kind: 'loading', pct, label }))}
          onReady={() => setPhase({ kind: 'playing' })}
          onError={(message) => setPhase({ kind: 'error', message })}
          loading={phase.kind === 'loading' ? phase : null}
        />
      ) : null}
      {phase.kind === 'landing' && <Landing onPlay={() => setPhase({ kind: 'loading', pct: 0, label: 'starting' })} />}
      {phase.kind === 'error' && (
        <div className="screen">
          <div className="sticker card">
            <h2>Oops, the corgi wiped out.</h2>
            <p className="mono">{phase.message}</p>
            <button className="sticker btn" onClick={() => setPhase({ kind: 'loading', pct: 0, label: 'retrying' })}>Retry</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Landing({ onPlay }: { onPlay: () => void }) {
  return (
    <div className="screen landing">
      <div className="title-block">
        <p className="tag sticker">physics lab · build P1</p>
        <h1 className="title">CORGI<br />SKATE</h1>
        <p className="sub">A small dog, a big board, real momentum.</p>
        <button className="sticker btn play" onClick={onPlay} autoFocus>Play</button>
      </div>
      <div className="sticker card controls">
        <h2>Controls</h2>
        <ul>
          {CONTROLS.map(([k, v]) => (
            <li key={k}><kbd>{k}</kbd><span>{v}</span></li>
          ))}
        </ul>
        <p className="note">Gamepad: left stick steer, X push, B brake, triggers pump.</p>
      </div>
    </div>
  );
}

function GameHost(props: {
  onProgress: (pct: number, label: string) => void;
  onReady: () => void;
  onError: (m: string) => void;
  loading: { pct: number; label: string } | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const cbs = useRef(props);
  cbs.current = props;

  useEffect(() => {
    let game: Game | null = null;
    let cancelled = false;
    const loaded = new Map<string, [number, number]>();
    (async () => {
      try {
        cbs.current.onProgress(5, 'loading runtime');
        const { Game } = await import('../game/Game'); // lazy: keeps the landing page light
        if (cancelled) return;
        const g = await Game.create(canvasRef.current!, overlayRef.current!, (l, t, label) => {
          loaded.set(label, [l, t]);
          let sl = 0, st = 0;
          loaded.forEach(([a, b]) => { sl += a; st += b; });
          cbs.current.onProgress(10 + Math.round((85 * sl) / Math.max(st, 1)), label);
        });
        if (cancelled) { g.dispose(); return; }
        game = g;
        g.onHud = setHud;
        (window as unknown as { __corgi?: Game }).__corgi = g;
        g.start();
        cbs.current.onReady();
      } catch (e) {
        console.error(e);
        if (!cancelled) cbs.current.onError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      game?.dispose();
      delete (window as unknown as { __corgi?: Game }).__corgi;
    };
  }, []);

  return (
    <div className="game-host">
      <canvas ref={canvasRef} className="game-canvas" tabIndex={0} aria-label="Corgi Skate game view" />
      <div ref={overlayRef} className="overlay" />
      {props.loading && (
        <div className="screen loading">
          <div className="sticker card">
            <h2>Waxing the board…</h2>
            <div className="bar"><div style={{ width: `${props.loading.pct}%` }} /></div>
            <p className="mono">{props.loading.pct}% · {props.loading.label}</p>
          </div>
        </div>
      )}
      {hud && !props.loading && (
        <div className="hud">
          <div className="sticker speed">
            <b>{(hud.speed * 3.6).toFixed(0)}</b>
            <span>km/h</span>
          </div>
          <div className="feed" aria-live="polite">
            {hud.feed.map((f) => (
              <div key={f.id} className={`sticker stamp ${f.kind}`}>{f.text}</div>
            ))}
          </div>
          <div className="hint">{hud.device === 'gamepad' ? 'Ⓧ push · LT pump' : 'W push · Space ollie · Shift pump · ` debug'}{hud.replay !== 'idle' ? ` · replay ${hud.replay}` : ''}</div>
          <div className="dev-buttons">
            <button className="sticker mini" onClick={() => (window as unknown as { __corgi: Game }).__corgi.toggleRecord()}>{hud.replay === 'recording' ? '■ stop rec' : '● rec'}</button>
            <button className="sticker mini" onClick={() => (window as unknown as { __corgi: Game }).__corgi.playReplay()}>▶ replay</button>
          </div>
        </div>
      )}
    </div>
  );
}
