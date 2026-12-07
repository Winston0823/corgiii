import type { SkateStateName } from '../skate/SkateState';

/** Typed gameplay events (spec §4). Tick = simulation tick, not render frame. */
export interface GameEvents extends Record<string, unknown> {
  Push: { tick: number; speed: number; deltaV: number };
  Pump: { tick: number; work: number; timing: number; curvature: number; contact: number; speedBefore: number; speedAfter: number };
  Takeoff: { tick: number; speed: number; reason: 'contactLoss' | 'pop' };
  /** Rolled over a lip onto a steep transition (pivot about the coping). */
  DropIn: { tick: number; speed: number };
  Land: { tick: number; impactSpeed: number; airTime: number; quality: 'clean' | 'wobble' | 'bail'; reasons: string[] };
  StateChange: { tick: number; from: SkateStateName; to: SkateStateName };
  Reset: { tick: number; spawnId: string; reason: 'manual' | 'outOfBounds' | 'spawn' };
  Bail: { tick: number; reason: string };
  TrickDetected: { tick: number; name: string; spinDeg: number; flips: number; airTime: number; grindTime?: number };
  RailEnter: { tick: number; railId: string; grind: '5050' | 'boardslide' };
  RailExit: { tick: number; railId: string; reason: 'end' | 'ollie' | 'slow' | 'obstruction'; duration: number };
  Checkpoint: { tick: number; id: string; time?: number };
  CourseStart: { tick: number; courseId: string };
  CourseFinish: { tick: number; courseId: string; time: number; best: number; medal: 'gold' | 'silver' | 'bronze' | null; newBest: boolean };
  CourseRespawn: { tick: number; courseId: string; checkpointId: string };
}
