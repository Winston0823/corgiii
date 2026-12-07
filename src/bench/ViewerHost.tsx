import { useEffect, useRef, useState } from 'react';
import { VIEWER_STATES, type Viewer, type ViewerState } from './Viewer';

/** Character viewer page: every animation state of the in-game corgi, orbitable. */
export function ViewerHost({ onExit }: { onExit: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [state, setState] = useState<ViewerState>('idle');
  const [error, setError] = useState('');
  useEffect(() => {
    let v: Viewer | null = null;
    let dead = false;
    import('./Viewer')
      .then(({ Viewer }) => Viewer.create(canvas.current!, import.meta.env.BASE_URL + 'assets/'))
      .then((x) => {
        if (dead) return x.dispose();
        v = x;
        (window as unknown as { __viewer?: Viewer }).__viewer = x;
        x.start();
        setViewer(x);
      })
      .catch((e) => setError(String(e?.message ?? e)));
    return () => {
      dead = true;
      v?.dispose();
    };
  }, []);
  const drag = useRef<{ x: number; y: number } | null>(null);
  return (
    <div className="game-host bench">
      <canvas
        ref={canvas}
        className="game-canvas"
        aria-label="Corgi character viewer"
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY }; if (viewer) viewer.auto = false; }}
        onPointerUp={() => (drag.current = null)}
        onPointerMove={(e) => {
          if (!drag.current || !viewer) return;
          viewer.yaw -= (e.clientX - drag.current.x) * 0.01;
          viewer.pitch = Math.max(-0.2, Math.min(1.2, viewer.pitch + (e.clientY - drag.current.y) * 0.01));
          drag.current = { x: e.clientX, y: e.clientY };
        }}
        onWheel={(e) => viewer && (viewer.distance = Math.max(0.8, Math.min(5, viewer.distance + e.deltaY * 0.002)))}
      />
      <div className="bench-bar sticker viewer-bar">
        <button className="sticker chip" onClick={onExit}>← Title</button>
        {(Object.keys(VIEWER_STATES) as ViewerState[]).map((s) => (
          <button key={s} className={`sticker chip ${state === s ? 'on' : ''}`} aria-pressed={state === s} onClick={() => { setState(s); viewer?.setState(s); }}>{s}</button>
        ))}
      </div>
      {error && <div className="screen"><div className="sticker card"><h2>Viewer failed</h2><p className="mono">{error}</p></div></div>}
    </div>
  );
}
