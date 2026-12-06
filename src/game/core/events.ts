import type { SkateStateName } from '../skate/SkateState';

/** Typed gameplay events (spec §4). Tick = simulation tick, not render frame. */
export interface GameEvents extends Record<string, unknown> {
  Push: { tick: number; speed: number; deltaV: number };
  Pump: { tick: number; work: number; timing: number; curvature: number; contact: number; speedBefore: number; speedAfter: number };
  Takeoff: { tick: number; speed: number; reason: 'contactLoss' | 'pop' };
  Land: { tick: number; impactSpeed: number; airTime: number };
  StateChange: { tick: number; from: SkateStateName; to: SkateStateName };
  Reset: { tick: number; spawnId: string; reason: 'manual' | 'outOfBounds' | 'spawn' };
  Bail: { tick: number; reason: string };
  TrickDetected: { tick: number; name: string };
  RailEnter: { tick: number; railId: string };
  RailExit: { tick: number; railId: string };
  Checkpoint: { tick: number; id: string };
}
