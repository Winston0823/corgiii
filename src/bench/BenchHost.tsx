import { useEffect, useRef, useState } from 'react';
import type { Benchmark, BenchMode } from './Benchmark';

const showTuning = import.meta.env.DEV || location.hash.includes('tune');

/** Visual benchmark page: A/B split, stats, and (dev) artist sliders. */
export function BenchHost({ onExit }: { onExit: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [bench, setBench] = useState<Benchmark | null>(null);
  const [mode, setMode] = useState<BenchMode>('split');
  const [stats, setStats] = useState<Benchmark['stats'] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let b: Benchmark | null = null;
    let dead = false;
    import('./Benchmark')
      .then(({ Benchmark }) => Benchmark.create(canvas.current!, import.meta.env.BASE_URL + 'assets/'))
      .then((x) => {
        if (dead) return x.dispose();
        b = x;
        x.onStats = setStats;
        x.start();
        (window as unknown as { __bench?: Benchmark }).__bench = x;
        setBench(x);
      })
      .catch((e) => setError(String(e?.message ?? e)));
    return () => {
      dead = true;
      b?.dispose();
    };
  }, []);
  const pick = (m: BenchMode) => {
    setMode(m);
    bench?.setMode(m);
  };
  return (
    <div className="game-host bench">
      <canvas ref={canvas} className="game-canvas" aria-label="Painterly benchmark view" />
      {mode === 'split' && (
        <>
          <div className="bench-label left sticker">standard lit</div>
          <div className="bench-label right sticker">painterly</div>
        </>
      )}
      <div className="bench-bar sticker">
        <button className="sticker chip" onClick={onExit}>← Title</button>
        {(['split', 'standard', 'painterly'] as const).map((m) => (
          <button key={m} className={`sticker chip ${mode === m ? 'on' : ''}`} aria-pressed={mode === m} onClick={() => pick(m)}>{m}</button>
        ))}
        <button className={`sticker chip ${bench?.orbit ? 'on' : ''}`} onClick={() => { if (bench) bench.orbit = !bench.orbit; setMode((x) => x); }}>orbit</button>
        {stats && <span className="mono">{stats.median.toFixed(1)} ms median · {stats.p95.toFixed(1)} p95 · {stats.calls} calls · {(stats.triangles / 1000).toFixed(1)}k tris · {stats.programs} programs</span>}
      </div>
      {showTuning && bench && <Tuning bench={bench} />}
      {error && <div className="screen"><div className="sticker card"><h2>Benchmark failed</h2><p className="mono">{error}</p></div></div>}
    </div>
  );
}

function Tuning({ bench }: { bench: Benchmark }) {
  const u = bench.uniforms;
  const [, force] = useState(0);
  const slider = (label: string, get: () => number, set: (v: number) => void, min: number, max: number, step: number) => (
    <label className="field slider" key={label}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} defaultValue={get()} onChange={(e) => { set(Number(e.target.value)); force((n) => n + 1); }} />
      <output>{get().toFixed(2)}</output>
    </label>
  );
  return (
    <div className="bench-tune sticker card">
      <h3>Look (dev)</h3>
      {slider('wrap', () => u.uWrap.value, (v) => (u.uWrap.value = v), 0, 1, 0.01)}
      {slider('ramp low', () => u.uRamp.value.x, (v) => (u.uRamp.value.x = v), 0, 0.6, 0.01)}
      {slider('ramp high', () => u.uRamp.value.y, (v) => (u.uRamp.value.y = v), 0.4, 1, 0.01)}
      {slider('shadow', () => u.uShadowStrength.value, (v) => (u.uShadowStrength.value = v), 0, 1, 0.01)}
      {slider('brush', () => u.uBrushStrength.value, (v) => (u.uBrushStrength.value = v), 0, 0.4, 0.01)}
      {slider('brush scale', () => u.uBrushScale.value, (v) => (u.uBrushScale.value = v), 0.1, 2, 0.01)}
      {slider('patches', () => u.uPatchStrength.value, (v) => (u.uPatchStrength.value = v), 0, 0.4, 0.01)}
      {slider('rim', () => u.uRimStrength.value, (v) => (u.uRimStrength.value = v), 0, 1, 0.01)}
      {slider('saturation', () => u.uSaturation.value, (v) => (u.uSaturation.value = v), 0.6, 1.5, 0.01)}
      {slider('cavity', () => u.uCavityStrength.value, (v) => (u.uCavityStrength.value = v), 0, 1, 0.01)}
      {slider('exposure', () => bench.renderer.toneMappingExposure, (v) => (bench.renderer.toneMappingExposure = v), 0.5, 1.6, 0.01)}
    </div>
  );
}
