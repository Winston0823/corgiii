import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Vector3 } from 'three';
import { Simulation } from '../../src/game/core/Simulation';
import type { LevelCollisionData } from '../../src/game/levels/LevelCollision';
import { actionBit, emptyFrame, type Action, type ActionFrame } from '../../src/game/input/actions';

export const labData = (): LevelCollisionData =>
  JSON.parse(readFileSync(fileURLToPath(new URL('../../public/assets/levels/lab.collision.json', import.meta.url)), 'utf8'));

export async function makeSim(spawnId = 'start') {
  return Simulation.create(labData(), { spawnId });
}

/** Scripted input: which actions are held at sim time t (seconds). */
export type Script = (t: number) => { held?: Action[]; steer?: number };

/** Run `seconds` of simulation, deriving per-tick frames (with edges) from a script. */
export function run(sim: Simulation, seconds: number, script: Script = () => ({}), onTick?: (sim: Simulation, t: number) => void) {
  const n = Math.round(seconds / sim.dt);
  let prevHeld = 0;
  const frame: ActionFrame = emptyFrame();
  for (let i = 0; i < n; i++) {
    const t = i * sim.dt;
    const s = script(t);
    let held = 0;
    for (const a of s.held ?? []) held |= actionBit[a];
    frame.held = held;
    frame.pressed = held & ~prevHeld;
    frame.released = prevHeld & ~held;
    frame.steer = s.steer ?? 0;
    prevHeld = held;
    sim.step(frame);
    onTick?.(sim, t + sim.dt);
  }
}

export const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);
