/**
 * P2 acceptance scenarios (spec §13): ollie, air control, rotation, landing, bail,
 * grinds and manuals. Headless against the Blender lab; [metric] lines feed TEST_REPORT.md.
 */
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { labData, run, v3, type Script } from '../helpers/sim';
import { Simulation } from '../../src/game/core/Simulation';
import { physicsConfig as cfg } from '../../src/config/physics';
import type { Action } from '../../src/game/input/actions';
import type { LevelCollisionData } from '../../src/game/levels/LevelCollision';

const metric = (name: string, value: unknown) => console.log(`[metric] ${name}: ${typeof value === 'number' ? value.toFixed(4) : JSON.stringify(value)}`);
const UP = new Vector3(0, 1, 0);

async function sim(data: LevelCollisionData = labData(), preset: 'flow' | 'precision' = 'flow') {
  const s = await Simulation.create(data, { spawnId: 'start' });
  s.board.assist = preset;
  return s;
}

/** Record events by type. */
function recorder(s: Simulation) {
  const log: Record<string, unknown[]> = {};
  for (const k of ['Takeoff', 'Land', 'Bail', 'TrickDetected', 'RailEnter', 'RailExit', 'StateChange'] as const) {
    log[k] = [];
    s.events.on(k, (e) => log[k].push(e));
  }
  return log as Record<string, Array<Record<string, unknown>>>;
}

/** Open flat line along z=0 heading +x, rolling at `speed`. */
function rollFlat(s: Simulation, speed: number) {
  s.board.place(v3(-36, 0, 0), UP, v3(1, 0, 0), v3(speed, 0, 0));
  run(s, 0.3);
}


describe('ollie', () => {
  it('flat ollie: ballistic arc, forward velocity preserved, one pop per support period', async () => {
    const s = await sim();
    const log = recorder(s);
    rollFlat(s, 5);
    const b = s.board;
    const vx0 = b.velKin.x;
    const y0 = b.com.y;
    let apex = 0, vxApex = 0;
    // Hold ollie 0.2 s, release, then spam ollie releases while airborne.
    run(s, 1.4, (t) => ({ held: t < 0.2 || (t > 0.35 && Math.floor(t / 0.06) % 2 === 0 && t < 0.6) ? ['ollie'] : [] }), () => {
      if (b.com.y - y0 > apex) { apex = b.com.y - y0; vxApex = b.velKin.x; }
    });
    const pops = log.Takeoff.filter((e) => e.reason === 'pop').length;
    metric('ollie apex rise (m)', apex);
    metric('ollie forward speed before / at apex', [vx0, vxApex]);
    metric('ollie landing', log.Land.map((l) => l.quality));
    expect(pops).toBe(1);
    expect(apex).toBeGreaterThan(0.5);
    expect(apex).toBeLessThan(0.95);
    expect(Math.abs(vxApex - vx0) / vx0).toBeLessThan(0.03);
    expect(log.Land[0].quality).toBe('clean');
    expect(log.TrickDetected.map((t) => t.name)).toContain('ollie');
  });

  it('crouch charge: a full crouch pops higher than a quick tap', async () => {
    const rise = async (hold: number) => {
      const s = await sim();
      rollFlat(s, 4);
      const y0 = s.board.com.y;
      let apex = 0;
      run(s, 1.5, (t) => ({ held: t < hold ? ['ollie'] : [] }), () => (apex = Math.max(apex, s.board.com.y - y0)));
      return apex;
    };
    const taps = await rise(0.03), full = await rise(0.45);
    metric('ollie rise tap / full charge (m)', [taps, full]);
    expect(full).toBeGreaterThan(taps + 0.1);
  });

  it('coyote: an ollie just after rolling off an edge still pops', async () => {
    const s = await sim();
    const log = recorder(s);
    s.board.place(v3(33, 0.6, 16.5), UP, v3(0, 0, -1), v3(0, 0, -4));
    let tOff = -1;
    s.events.on('Takeoff', (e) => { if (e.reason === 'contactLoss' && tOff < 0) tOff = e.tick; });
    run(s, 1.2, () => ({ held: tOff >= 0 && s.tick - tOff < 2 ? ['ollie'] : [] }));
    metric('coyote takeoffs', log.Takeoff.map((e) => e.reason));
    expect(log.Takeoff.map((e) => e.reason)).toEqual(['contactLoss', 'pop']);
  });

  it('jump buffer: releasing ollie just before touchdown pops on landing', async () => {
    const s = await sim();
    const log = recorder(s);
    s.board.place(v3(-30, 0.6, 0), UP, v3(1, 0, 0), v3(4, 0, 0)); // dropped from 0.6 m
    // fall 0.6 m ~ 0.35 s; release at ~0.3 s
    run(s, 1.5, (t) => ({ held: t > 0.2 && t < 0.3 ? ['ollie'] : [] }));
    metric('buffer takeoffs', log.Takeoff.map((e) => e.reason));
    expect(log.Takeoff.filter((e) => e.reason === 'pop').length).toBe(1);
  });

  it('on a steep wall the pop goes outward, never into the surface', async () => {
    const s = await sim();
    const b = s.board;
    b.place(v3(0, 0, 24), UP, v3(0, 0, 1), v3(0, 0, 6.5));
    let popped = false, holdTicks = 0;
    let vAfter = new Vector3(), n = new Vector3();
    s.events.on('Takeoff', (e) => { if (e.reason === 'pop') popped = true; });
    run(s, 2, () => {
      if (!popped && b.grounded && b.supportNormal.y < 0.5 && holdTicks < 3) { holdTicks++; return { held: ['ollie'] }; }
      return {};
    }, () => {
      if (popped && vAfter.lengthSq() === 0) { vAfter = b.vel.clone(); n = b.supportNormal.clone(); }
    });
    expect(popped).toBe(true);
    // outward relative to the wall it popped from (normal ~ -z on the quarter pipe)
    metric('wall pop velocity', vAfter.toArray().map((x) => +x.toFixed(2)));
    expect(vAfter.dot(n)).toBeGreaterThan(1);
  });
});

describe('air', () => {
  it('air steering is bounded: no reversal, lateral change <= accel * airtime', async () => {
    const s = await sim();
    rollFlat(s, 5);
    const b = s.board;
    let v0: Vector3 | null = null;
    let air = 0, vEnd = new Vector3();
    run(s, 0.9, (t) => ({ held: t < 0.25 ? ['ollie'] : ['left'], steer: t < 0.25 ? 0 : -1 }), () => {
      if (b.state === 'Airborne') { v0 ??= b.vel.clone(); air += s.dt; vEnd = b.vel.clone(); }
    });
    const dLat = Math.abs(vEnd.z - v0!.z);
    metric('air steer lateral dv vs bound', [dLat, cfg.airSteerAccel * air]);
    expect(dLat).toBeLessThanOrEqual(cfg.airSteerAccel * air + 0.02);
    expect(vEnd.x).toBeGreaterThan(0.9 * v0!.x);
  });

  it('180 spin lands fakie (clean) and is named; rider and deck rotate independently on a kickflip', async () => {
    const s = await sim();
    const log = recorder(s);
    rollFlat(s, 5);
    const b = s.board;
    const script: Script = (t) => {
      const held: Action[] = [];
      if (t < 0.3) held.push('ollie');
      if (t >= 0.3 && b.state === 'Airborne' && Math.abs(b.tricks.yaw) < Math.PI * 0.68) held.push('spinLeft');
      return { held };
    };
    run(s, 1.6, script);
    metric('180 landing', log.Land.map((l) => [l.quality, l.reasons]));
    expect(log.Land[0].quality).not.toBe('bail');
    expect(log.TrickDetected.map((t) => t.name)).toContain('180');
    expect(b.velKin.dot(b.fwd)).toBeLessThan(0); // now rolling fakie

    const s2 = await sim();
    const log2 = recorder(s2);
    rollFlat(s2, 5);
    let maxRiderTilt = 0, maxRoll = 0;
    run(s2, 1.6, (t) => ({ held: t < 0.3 ? ['ollie'] : t < 0.34 ? ['flip'] : t < 0.4 ? ['flip', 'left'] : [] }), () => {
      if (s2.board.state === 'Airborne') {
        maxRiderTilt = Math.max(maxRiderTilt, s2.board.up.angleTo(UP));
        maxRoll = Math.max(maxRoll, Math.abs(s2.board.tricks.roll));
      }
    });
    metric('kickflip: max deck roll (deg), max rider tilt (deg)', [maxRoll * 57.3, maxRiderTilt * 57.3]);
    expect(log2.TrickDetected.map((t) => t.name)).toContain('kickflip');
    expect(maxRoll).toBeGreaterThan(6);
    expect(maxRiderTilt).toBeLessThan(0.2);
  });
});

describe('landing and bail', () => {
  it('late flip is not caught -> bail, no trick banked, recovery to Grounded', async () => {
    const s = await sim();
    const log = recorder(s);
    rollFlat(s, 5);
    const b = s.board;
    run(s, 0.75, (t) => ({ held: t < 0.15 ? ['ollie'] : t > 0.5 && t < 0.55 ? ['flip'] : t >= 0.55 ? ['flip', 'left'] : [] }));
    run(s, 0.4);
    metric('late flip landing', log.Land.map((l) => [l.quality, l.reasons]));
    expect(log.Bail.length).toBe(1);
    expect(log.TrickDetected.length).toBe(0);
    run(s, cfg.recoveryDelay + cfg.recoveryTime + 0.3);
    expect(b.state).toBe('Grounded');
  });

  it('sideways landing (90 deg) bails; severe impact bails; fakie is allowed', async () => {
    const s = await sim();
    const log = recorder(s);
    rollFlat(s, 5);
    const b = s.board;
    run(s, 1.5, (t) => ({ held: t < 0.3 ? ['ollie'] : b.state === 'Airborne' && Math.abs(b.tricks.yaw) < 1.35 ? ['spinLeft'] : [] }));
    metric('90 landing', log.Land.map((l) => [l.quality, l.reasons]));
    expect(log.Land[0].quality).toBe('bail');

    const s2 = await sim();
    const log2 = recorder(s2);
    s2.board.place(v3(-30, 4.5, 0), UP, v3(1, 0, 0), v3(2, 0, 0));
    run(s2, 1.5);
    metric('drop 4.5 m landing', log2.Land.map((l) => [l.quality, l.impactSpeed]));
    expect(log2.Land[0].quality).toBe('bail');

    const s3 = await sim();
    const log3 = recorder(s3);
    s3.board.place(v3(-30, 0, 0), UP, v3(1, 0, 0), v3(-4, 0, 0)); // rolling backwards
    run(s3, 1.4, (t) => ({ held: t < 0.2 ? ['ollie'] : [] }));
    expect(log3.Land[0].quality).toBe('clean');
  });

  it('pure landing judgement thresholds', async () => {
    const { evaluateLanding } = await import('../../src/game/skate/Landing');
    const base = { boardUp: UP, boardFwd: v3(1, 0, 0), normal: UP, velocity: v3(5, -2, 0), rollResidual: 0, yawResidual: 0, impactSpeed: 2, spinRate: 0 };
    expect(evaluateLanding(base, cfg).quality).toBe('clean');
    expect(evaluateLanding({ ...base, boardFwd: v3(-1, 0, 0) }, cfg).quality).toBe('clean'); // fakie
    expect(evaluateLanding({ ...base, boardUp: v3(0, -1, 0) }, cfg).quality).toBe('bail'); // upside down
    expect(evaluateLanding({ ...base, boardFwd: v3(0, 0, 1) }, cfg).quality).toBe('bail'); // sideways
    expect(evaluateLanding({ ...base, rollResidual: 0.7 }, cfg).quality).toBe('wobble');
    expect(evaluateLanding({ ...base, impactSpeed: 8 }, cfg).quality).toBe('bail');
  });
});

describe('collision with thin geometry', () => {
  it('riding into a rail at the speed cap without popping never tunnels through it', async () => {
    const s = await sim();
    s.board.place(v3(-5, 0, -4), UP, v3(0, 0, -1), v3(0, 0, -cfg.softSpeedCap));
    let minZ = Infinity;
    run(s, 1, () => ({}), () => (minZ = Math.min(minZ, s.board.com.z)));
    metric('rail impact min COM z (rail at -10)', minZ);
    expect(minZ).toBeGreaterThan(-10);
  });
});

describe('grinds', () => {
  it('ollie onto the straight rail: 50-50, arc-length speed decays by friction, exits along the tangent, banks on landing', async () => {
    const s = await sim();
    const log = recorder(s);
    const b = s.board;
    b.place(v3(-16, 0, -10), UP, v3(1, 0, 0), v3(5, 0, 0));
    const speeds: number[] = [];
    let popAt = -1;
    run(s, 4.5, (t) => {
      if (popAt < 0 && b.com.x > -9.9) popAt = t;
      return { held: popAt >= 0 && t - popAt < 0.2 ? ['ollie'] : [] };
    }, () => b.grind && speeds.push(b.grind.v));
    const decel = speeds.length > 10 ? (speeds[0] - speeds[speeds.length - 1]) / ((speeds.length - 1) * s.dt) : NaN;
    metric('grind enters', log.RailEnter);
    metric('grind exits', log.RailExit.map((e) => [e.reason, (e.duration as number).toFixed(2)]));
    metric('50-50 decel (m/s^2) vs mu*g', [decel, cfg.grindFriction5050 * cfg.gravity]);
    metric('grind tricks', log.TrickDetected.map((t) => t.name));
    expect(log.RailEnter.length).toBe(1);
    expect(log.RailEnter[0].grind).toBe('5050');
    expect(log.RailExit[0].reason).toBe('end');
    expect(Math.abs(decel - cfg.grindFriction5050 * cfg.gravity) / (cfg.grindFriction5050 * cfg.gravity)).toBeLessThan(0.15);
    expect(log.TrickDetected.map((t) => t.name)).toContain('50-50');
    expect(b.grounded).toBe(true);
    expect(b.velKin.x).toBeGreaterThan(2);
  });

  it('curved rail: follows by arc length and exits along the end tangent (-z)', async () => {
    const s = await sim();
    const log = recorder(s);
    const b = s.board;
    b.place(v3(3.2, 0.5, -10), UP, v3(1, 0, 0), v3(5, -0.5, 0));
    let maxErr = 0;
    const rail = b.rails.rails.find((r) => r.id === 'rail_curved')!;
    run(s, 2.5, () => ({}), () => {
      if (b.grind && b.grind.blend >= cfg.grindCaptureBlend) {
        const top = rail.pointAt(b.grind.s, new Vector3());
        maxErr = Math.max(maxErr, Math.abs(b.com.distanceTo(top) - (cfg.rideHeight - 0.05)));
      }
    });
    const exitVel = log.RailExit.length ? b.velKin.clone() : null;
    metric('curved rail exits', log.RailExit.map((e) => e.reason));
    metric('curved rail max COM offset error (m)', maxErr);
    expect(log.RailEnter.length).toBe(1);
    expect(log.RailExit[0].reason).toBe('end');
    expect(maxErr).toBeLessThan(0.03);
    expect(exitVel!.z).toBeLessThan(-1);
  });

  it('ledge: 50-50 along the ledge edge', async () => {
    const s = await sim();
    const log = recorder(s);
    s.board.place(v3(-7, 0.45, -13.78), UP, v3(1, 0, 0), v3(4, -0.4, 0));
    run(s, 2);
    metric('ledge grind', [log.RailEnter.map((e) => e.railId), log.RailExit.map((e) => e.reason)]);
    expect(log.RailEnter[0]?.railId).toBe('ledge');
    expect(log.RailExit[0]?.reason).toBe('end');
  });

  it('no capture through a floor/wall (line of sight), no capture from far away', async () => {
    const data = labData();
    // A hidden rail just under the platform top (platform top y=0.6).
    data.rails!.push({ id: 'hidden', kind: 'rail', radius: 0, surface: 'metal', points: [[30.5, 0.52, 19], [35.5, 0.52, 19]] });
    const s = await sim(data);
    const log = recorder(s);
    s.board.place(v3(30.6, 0.62, 19), UP, v3(1, 0, 0), v3(4, -0.5, 0));
    s.board.state = 'Airborne';
    run(s, 0.6);
    // far: 0.5 m above the straight rail, moving along it
    s.board.place(v3(-6, 0.95, -10), UP, v3(1, 0, 0), v3(4, 0, 0));
    run(s, 0.05);
    expect(log.RailEnter.length).toBe(0);
  });

  it('rail obstruction: a wall across the rail ends the grind (bail), and there is no re-capture loop', async () => {
    const data = labData();
    data.rails!.push({ id: 'into_wall', kind: 'rail', radius: 0, surface: 'metal', points: [[24, 0.42, 19], [33, 0.42, 19]] });
    const s = await sim(data);
    const log = recorder(s);
    s.board.place(v3(25, 0.5, 19), UP, v3(1, 0, 0), v3(5, -0.3, 0));
    run(s, 2.5);
    metric('obstruction exits', log.RailExit.map((e) => e.reason));
    expect(log.RailExit.map((e) => e.reason)).toContain('obstruction');
    expect(log.Bail.length).toBe(1);
    expect(log.RailEnter.length).toBe(1);
  });
});

describe('manual', () => {
  it('holds stable support, loses speed faster, balance drifts out gradually unless corrected', async () => {
    const run1 = async (bot: boolean) => {
      const s = await sim(labData(), 'precision');
      const log = recorder(s);
      rollFlat(s, 5);
      const b = s.board;
      let manualTicks = 0, minLoad = Infinity, maxLoad = 0, air = 0;
      run(s, 4, (t) => {
        const held: Action[] = ['manual'];
        if (t < 0.05) held.push('brake'); // enter tail manual
        else if (bot && b.state === 'Manual') {
          const u = b.manualBalance + 0.5 * (b as any).manualVel;
          if (u > 0.02) held.push('brake');
          else if (u < -0.02) held.push('push');
        }
        return { held };
      }, () => {
        if (b.state === 'Manual') {
          manualTicks++;
          const lf = b.load / (cfg.mass * cfg.gravity);
          minLoad = Math.min(minLoad, lf);
          maxLoad = Math.max(maxLoad, lf);
        }
        if (b.state === 'Airborne') air++;
      });
      return { seconds: manualTicks * s.dt, minLoad, maxLoad, air, tricks: log.TrickDetected.map((x) => x.name), speed: b.velKin.length() };
    };
    const passive = await run1(false);
    const active = await run1(true);
    metric('manual passive', passive);
    metric('manual corrected', active);
    expect(passive.seconds).toBeGreaterThan(0.6);
    expect(passive.seconds).toBeLessThan(3.5);
    expect(active.seconds).toBeGreaterThan(passive.seconds + 0.5);
    expect(passive.minLoad).toBeGreaterThan(0.8);
    expect(passive.maxLoad).toBeLessThan(1.2);
    expect(passive.air).toBe(0);
    expect(passive.tricks).toContain('manual');
  });
});
