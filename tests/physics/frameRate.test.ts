/**
 * Frame-rate independence (spec §13): the same wall-clock input script, sampled at
 * 30/60/120 render FPS through the real FixedClock + InputState latching, must give
 * comparable trajectories (< 2% distance deviation).
 */
import { expect, it } from 'vitest';
import { makeSim } from '../helpers/sim';
import { FixedClock } from '../../src/game/core/FixedClock';
import { InputState } from '../../src/game/input/InputState';
import { emptyFrame, type Action } from '../../src/game/input/actions';
import { physicsConfig as cfg } from '../../src/config/physics';

const script = (t: number): Action[] => {
  const a: Action[] = [];
  if (t < 3) a.push('push');
  if (t > 3.2 && t < 4.4) a.push('right');
  if (t > 5 && t < 5.5) a.push('pump');
  if (t > 6 && t < 7) a.push('left');
  return a;
};

async function runAt(fps: number, seconds: number) {
  const sim = await makeSim('start');
  const clock = new FixedClock({ hz: cfg.fixedHz, maxStepsPerFrame: cfg.maxStepsPerFrame, maxFrameDelta: cfg.maxFrameDelta });
  const input = new InputState();
  const frame = emptyFrame();
  let held = new Set<Action>();
  let path = 0;
  const prev = sim.board.com.clone();
  for (let i = 0; i < Math.round(seconds * fps); i++) {
    const t = i / fps;
    const now = new Set(script(t));
    for (const a of now) if (!held.has(a)) input.press(a, t * 1000);
    for (const a of held) if (!now.has(a)) input.release(a);
    held = now;
    const steps = clock.advance(1 / fps);
    for (let s = 0; s < steps; s++) {
      sim.step(input.consumeFrame(frame));
      path += sim.board.com.distanceTo(prev);
      prev.copy(sim.board.com);
    }
  }
  return { pos: sim.board.com.clone(), path };
}

it('30/60/120 FPS give the same trajectory within 2% of distance travelled', async () => {
  const base = await runAt(60, 9);
  for (const fps of [30, 120, 144]) {
    const r = await runAt(fps, 9);
    const dev = r.pos.distanceTo(base.pos) / base.path;
    console.log(`[metric] ${fps} fps vs 60: end-point deviation ${(dev * 100).toFixed(3)}% of ${base.path.toFixed(2)} m path`);
    expect(dev).toBeLessThan(0.02);
  }
});
