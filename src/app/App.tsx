import { useEffect, useRef, useState } from 'react';
import type { Game, HudState } from '../game/Game';
import { settingsStore } from './settingsStore';
import { ControlsGuide, PauseMenu, SettingsPanel, useSettings } from './Menus';
import { lazy, Suspense } from 'react';

const ViewerHost = lazy(() => import('../bench/ViewerHost').then((m) => ({ default: m.ViewerHost })));
const BenchHost = lazy(() => import('../bench/BenchHost').then((m) => ({ default: m.BenchHost })));

type Phase = { kind: 'bench' } | { kind: 'viewer' } | { kind: 'landing' } | { kind: 'loading'; pct: number; label: string } | { kind: 'playing' } | { kind: 'error'; message: string };


export function App() {
  const [phase, setPhase] = useState<Phase>(location.hash.startsWith('#bench') ? { kind: 'bench' } : location.hash.startsWith('#viewer') ? { kind: 'viewer' } : { kind: 'landing' });
  if (phase.kind === 'viewer') {
    return (
      <div className="app">
        <Suspense fallback={null}>
          <ViewerHost onExit={() => { history.replaceState(null, '', location.pathname); setPhase({ kind: 'landing' }); }} />
        </Suspense>
      </div>
    );
  }
  if (phase.kind === 'bench') {
    return (
      <div className="app">
        <Suspense fallback={null}>
          <BenchHost onExit={() => { history.replaceState(null, '', location.pathname); setPhase({ kind: 'landing' }); }} />
        </Suspense>
      </div>
    );
  }
  return (
    <div className="app">
      {phase.kind === 'playing' || phase.kind === 'loading' ? (
        <GameHost
          onQuit={() => setPhase({ kind: 'landing' })}
          onProgress={(pct, label) => setPhase((p) => (p.kind === 'playing' ? p : { kind: 'loading', pct, label }))}
          onReady={() => setPhase({ kind: 'playing' })}
          onError={(message) => setPhase({ kind: 'error', message })}
          loading={phase.kind === 'loading' ? phase : null}
        />
      ) : null}
      {phase.kind === 'landing' && <Landing onPlay={() => setPhase({ kind: 'loading', pct: 0, label: 'starting' })} onBench={() => { history.replaceState(null, '', '#bench'); setPhase({ kind: 'bench' }); }} onViewer={() => { history.replaceState(null, '', '#viewer'); setPhase({ kind: 'viewer' }); }} />}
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

function Landing({ onPlay, onBench, onViewer }: { onPlay: () => void; onBench: () => void; onViewer: () => void }) {
  const [showSettings, setShowSettings] = useState(false);
  return (
    <div className="screen landing">
      <div className="title-block">
        <p className="tag sticker">skate lab · build P3</p>
        <h1 className="title">CORGI<br />SKATE</h1>
        <p className="sub">A small dog, a big board, real momentum.</p>
        <div className="row-buttons">
          <button className="sticker btn play" onClick={onPlay} autoFocus>Play</button>
          <button className="sticker btn alt" onClick={() => setShowSettings((v) => !v)} aria-expanded={showSettings}>Settings</button>
          <button className="sticker btn alt" onClick={onBench}>Look lab</button>
          <button className="sticker btn alt" onClick={onViewer}>Meet the corgi</button>
        </div>
      </div>
      <div className="sticker card controls">
        <h2>{showSettings ? 'Settings' : 'Controls'}</h2>
        {showSettings ? <SettingsPanel game={null} /> : <ControlsGuide device="keyboard" />}
        {!showSettings && <p className="note">Gamepad works too: left stick steer, A ollie, X push, LT pump, RT flip. Esc / Menu pauses.</p>}
      </div>
    </div>
  );
}

function GameHost(props: {
  onQuit: () => void;
  onProgress: (pct: number, label: string) => void;
  onReady: () => void;
  onError: (m: string) => void;
  loading: { pct: number; label: string } | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [paused, setPaused] = useState(false);
  const settings = useSettings();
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
        const g = await Game.create(canvasRef.current!, overlayRef.current!, settingsStore, (l, t, label) => {
          loaded.set(label, [l, t]);
          let sl = 0, st = 0;
          loaded.forEach(([a, b]) => { sl += a; st += b; });
          cbs.current.onProgress(10 + Math.round((85 * sl) / Math.max(st, 1)), label);
        });
        if (cancelled) { g.dispose(); return; }
        game = g;
        g.onHud = setHud;
        g.onPauseChange = setPaused;
        setGame(g);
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
      {game && paused && <PauseMenu game={game} device={hud?.device ?? 'keyboard'} onQuit={props.onQuit} />}
      {hud && !props.loading && !paused && (
        <div className="hud">
          {settings.showSpeed && (
            <div className="sticker speed">
              <b>{(hud.speed * 3.6).toFixed(0)}</b>
              <span>km/h</span>
            </div>
          )}
          {hud.course && hud.course.state !== 'idle' && (
            <div className={`sticker course-timer ${hud.course.state}`} aria-live="off">
              <span className="label">{hud.course.name}</span>
              <b className="mono">{hud.course.time.toFixed(2)}</b>
              <span className="label">
                {hud.course.state === 'running'
                  ? `checkpoint ${Math.max(0, hud.course.next - 1)}/${hud.course.total - 1}`
                  : `${hud.course.medal ?? 'finished'}${hud.course.best !== null ? ` · best ${hud.course.best.toFixed(2)}` : ''}`}
              </span>
            </div>
          )}
          <div className="feed" aria-live="polite">
            {hud.feed.map((f) => (
              <div key={f.id} className={`sticker stamp ${f.kind}`}>{f.text}</div>
            ))}
          </div>
          <div className="hint">{hud.device === 'gamepad' ? 'X push · A ollie · LT pump · Menu pause' : 'W push · Space ollie · Shift pump · Esc pause'}{hud.replay !== 'idle' ? ` · replay ${hud.replay}` : ''}</div>
          <div className="dev-buttons">
            <button className="sticker mini" onClick={() => (window as unknown as { __corgi: Game }).__corgi.toggleRecord()}>{hud.replay === 'recording' ? '■ stop rec' : '● rec'}</button>
            <button className="sticker mini" onClick={() => (window as unknown as { __corgi: Game }).__corgi.playReplay()}>▶ replay</button>
          </div>
        </div>
      )}
    </div>
  );
}
