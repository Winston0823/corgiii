/**
 * Line-following test bot (P6): steers toward a look-ahead point on a polyline, pushes to a
 * target speed, and can ollie when it crosses given trigger planes. Used to prove park lines
 * are rideable with the real board motor and ordinary inputs (no teleports, no forces).
 */
import { Vector3 } from 'three';
import type { Simulation } from '../../src/game/core/Simulation';
import type { Action } from '../../src/game/input/actions';
import { actionBit, emptyFrame } from '../../src/game/input/actions';

export interface BotOpts {
  targetSpeed?: number;
  lookAhead?: number;
  gain?: number;
  /** Ollie when the rider passes within `radius` of a point (hold `hold` s). */
  ollies?: Array<{ at: [number, number, number]; radius?: number; hold?: number }>;
  /** Hold grind while within `radius` of these points (rail capture). */
  grinds?: Array<{ at: [number, number, number]; radius?: number }>;
  maxSeconds?: number;
  /** Stop when within this distance of the last point. */
  finishRadius?: number;
  pump?: boolean;
  onTick?: () => void;
}

export interface BotResult {
  finished: boolean;
  seconds: number;
  maxLateralError: number;
  states: Record<string, number>;
  bails: number;
  minY: number;
  path: Vector3[];
}

/** Closest point on the polyline (xz distance) and the look-ahead target beyond it. */
function target(line: Vector3[], p: Vector3, ahead: number) {
  let best = Infinity, seg = 0, tBest = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1];
    const abx = b.x - a.x, abz = b.z - a.z;
    const L2 = abx * abx + abz * abz || 1e-9;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.z - a.z) * abz) / L2));
    const dx = a.x + abx * t - p.x, dz = a.z + abz * t - p.z;
    const d = dx * dx + dz * dz;
    if (d < best) { best = d; seg = i; tBest = t; }
  }
  let rem = ahead;
  let i = seg;
  let q = line[i].clone().lerp(line[i + 1], tBest);
  while (rem > 0 && i < line.length - 1) {
    const d = Math.hypot(line[i + 1].x - q.x, line[i + 1].z - q.z);
    if (d >= rem) { q.lerp(line[i + 1], rem / d); rem = 0; }
    else { rem -= d; i++; q = line[i].clone(); }
  }
  return { error: Math.sqrt(best), target: q };
}

export function followLine(sim: Simulation, points: Array<[number, number, number]>, o: BotOpts = {}): BotResult {
  const line = points.map((p) => new Vector3(...p));
  const b = sim.board;
  const res: BotResult = { finished: false, seconds: 0, maxLateralError: 0, states: {}, bails: 0, minY: Infinity, path: [] };
  const offBail = sim.events.on('Bail', () => res.bails++);
  const end = line[line.length - 1];
  const fired = new Set<number>();
  let ollieUntil = -1;
  let done = false;
  const step = sim.dt;
  const frame = emptyFrame();
  let prevHeld = 0;
  let t = 0;
  while (!done && t < (o.maxSeconds ?? 40)) {
    const cmd = ((): { held: Action[]; steer: number } => {
      const { error, target: tgt } = target(line, b.com, o.lookAhead ?? 2.5);
      res.maxLateralError = Math.max(res.maxLateralError, error);
      const d = tgt.clone().sub(b.com).setY(0).normalize();
      const f = b.fwd.clone().setY(0).normalize();
      const err = Math.atan2(f.z * d.x - f.x * d.z, f.dot(d));
      const steer = Math.max(-1, Math.min(1, -(o.gain ?? 2.2) * err));
      const held: Action[] = [];
      const speed = b.velKin.length();
      for (const [k, ol] of (o.ollies ?? []).entries()) {
        if (!fired.has(k) && b.com.distanceTo(new Vector3(...ol.at)) < (ol.radius ?? 0.6)) {
          fired.add(k);
          ollieUntil = t + (ol.hold ?? 0.18);
        }
      }
      if (t < ollieUntil) held.push('ollie');
      else if (speed < (o.targetSpeed ?? 5) && b.state === 'Grounded' && Math.abs(err) < 0.5) held.push('push');
      for (const g of o.grinds ?? []) if (b.com.distanceTo(new Vector3(...g.at)) < (g.radius ?? 3)) held.push('grind');
      if (o.pump && b.state === 'Grounded') held.push('pump');
      return { held, steer };
    })();
    let bits = 0;
    for (const a of cmd.held) bits |= actionBit[a];
    frame.held = bits;
    frame.pressed = bits & ~prevHeld;
    frame.released = prevHeld & ~bits;
    frame.steer = cmd.steer;
    prevHeld = bits;
    sim.step(frame);
    o.onTick?.();
    t += step;
    res.states[b.state] = (res.states[b.state] ?? 0) + 1;
    res.minY = Math.min(res.minY, b.com.y);
    if (Math.round(t * 60) % 15 === 0) res.path.push(b.com.clone());
    if (Math.hypot(b.com.x - end.x, b.com.z - end.z) < (o.finishRadius ?? 1.5)) done = res.finished = true;
  }
  res.seconds = t;
  offBail();
  return res;
}
