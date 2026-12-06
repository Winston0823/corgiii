/**
 * Physics acceptance scenarios (spec §13), run headless against the Blender lab.
 * Each test logs its measured numbers with a [metric] prefix for TEST_REPORT.md.
 */
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { makeSim, run, v3, type Script } from '../helpers/sim';
import type { Simulation } from '../../src/game/core/Simulation';
import { physicsConfig as cfg } from '../../src/config/physics';

const metric = (name: string, value: unknown) => console.log(`[metric] ${name}: ${typeof value === 'number' ? value.toFixed(4) : JSON.stringify(value)}`);

/** Energy not explained by logged push/pump/rolling/brake/drag/grip work (J). */
function unexplained(sim: Simulation, E0: number, w0: Record<string, number>) {
  const w = sim.board.work;
  const logged = (['push', 'pump', 'roll', 'brake', 'drag', 'grip'] as const).reduce((s, k) => s + (w[k] - w0[k]), 0);
  return sim.energy - E0 - logged;
}

/** Local maxima of COM height above `minY` (peak per half-pipe pass). */
function peaks(sim: Simulation, seconds: number, script?: Script, minY = 0.45) {
  const ys: number[] = [];
  let prevVy = 0;
  run(sim, seconds, script, () => {
    const vy = sim.board.velKin.y;
    if (prevVy > 0 && vy <= 0 && sim.board.com.y > minY) ys.push(sim.board.com.y);
    prevVy = vy;
  });
  return ys;
}

describe('flat ground', () => {
  it('coast: speed declines gradually, never reverses, stops without jitter', async () => {
    const sim = await makeSim('flat');
    const b = sim.board;
    // 75 m clear line along z=0 (no obstacles) so the whole coast stays on flat ground.
    b.place(v3(-36, 0, 0), v3(0, 1, 0), v3(1, 0, 0));
    run(sim, 2.2, () => ({ held: ['push'] }));
    run(sim, 0.4); // let the last push effort finish
    let prev = b.velKin.length();
    let maxIncrease = 0;
    let minVf = Infinity;
    let decelSamples = 0;
    let decelSum = 0;
    run(sim, 40, () => ({}), () => {
      const s = b.velKin.length();
      maxIncrease = Math.max(maxIncrease, s - prev);
      if (s > 1) { decelSum += (prev - s) / sim.dt; decelSamples++; }
      minVf = Math.min(minVf, b.velKin.dot(b.fwd));
      prev = s;
    });
    metric('coast mean decel above 1 m/s (m/s^2)', decelSum / decelSamples);
    metric('coast max per-tick speed increase (m/s)', maxIncrease);
    metric('coast final speed (m/s)', b.velKin.length());
    expect(b.state).toBe('Grounded');
    expect(maxIncrease).toBeLessThan(2e-3);
    expect(minVf).toBeGreaterThan(-1e-3); // never rolls backwards
    // at rest: no jitter
    let jitter = 0;
    run(sim, 2, () => ({}), () => (jitter = Math.max(jitter, b.velKin.length())));
    metric('rest jitter (m/s)', jitter);
    expect(jitter).toBeLessThan(5e-3);
  });

  it('push: consistent cadence; holding push cannot exceed the flat push target', async () => {
    const sim = await makeSim('flat');
    const ticks: number[] = [];
    sim.events.on('Push', (e) => ticks.push(e.tick));
    let maxSpeed = 0;
    run(sim, 7, () => ({ held: ['push'] }), () => (maxSpeed = Math.max(maxSpeed, sim.board.velKin.length())));
    const gaps = ticks.slice(1).map((t, i) => (t - ticks[i]) * sim.dt);
    metric('push count in 7 s', ticks.length);
    metric('min push gap (s)', Math.min(...gaps));
    metric('max speed holding push (m/s)', maxSpeed);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(cfg.pushInterval - 1e-9);
    expect(maxSpeed).toBeLessThanOrEqual(cfg.pushTargetSpeed + 0.05);
    expect(maxSpeed).toBeGreaterThan(cfg.pushTargetSpeed - 0.6);
  });

  it('carve: heading changes smoothly, velocity follows through grip, faster = wider', async () => {
    const radius = async (pushTime: number) => {
      const sim = await makeSim('flat');
      run(sim, pushTime, () => ({ held: ['push'] }));
      run(sim, 0.4);
      const b = sim.board;
      const speed = b.velKin.length();
      const yaw0 = Math.atan2(b.fwd.x, b.fwd.z);
      run(sim, 0.5, () => ({ steer: 1 }));
      const yaw1 = Math.atan2(b.fwd.x, b.fwd.z);
      const rate = Math.abs(yaw1 - yaw0) / 0.5;
      const lateralDot = Math.abs(b.velKin.clone().normalize().dot(b.left));
      return { speed, R: speed / rate, lateralDot, slip: b.slip };
    };
    const slow = await radius(0.8);
    const fast = await radius(4);
    metric('carve slow', slow);
    metric('carve fast', fast);
    expect(fast.R).toBeGreaterThan(slow.R);
    expect(fast.lateralDot).toBeLessThan(0.2); // velocity follows heading (no sideways drift)
    // high-speed curvature limited by grip: a_lat = v^2/R <= mu*g (+5% tolerance)
    expect(fast.speed ** 2 / fast.R).toBeLessThanOrEqual(cfg.lateralGrip * cfg.gravity * 1.05);
  });
});

describe('banks', () => {
  it.each([
    ['bank10', 10],
    ['bank20', 20],
  ])('%s: uphill decel = g sin(theta) + rolling (no double gravity), no seam bounce', async (spawn, deg) => {
    const sim = await makeSim(spawn);
    const b = sim.board;
    // Enough speed to climb most of the 1.5 m bank but not reach the deck edge.
    run(sim, 1.9, () => ({ held: ['push'] }));
    const th = (deg * Math.PI) / 180;
    const errs: number[] = [];
    let airborne = 0;
    let prevS = b.velKin.length();
    let maxY = 0;
    run(sim, 3.5, () => ({}), () => {
      if (b.state === 'Airborne') airborne++;
      maxY = Math.max(maxY, b.com.y);
      const s = b.velKin.length();
      const pushing = sim.tick * sim.dt < 2.4;
      const onSlope = !pushing && Math.abs(b.supportNormal.angleTo(new Vector3(0, 1, 0)) - th) < 0.01 && b.velKin.dot(b.fwd) > 0.5;
      if (onSlope) {
        const a = (s - prevS) / sim.dt;
        const expected = -(cfg.gravity * Math.sin(th) + cfg.rollingDecel * Math.cos(th) + cfg.dragCoeff * s * s);
        errs.push((a - expected) / expected);
      }
      prevS = s;
    });
    const meanErr = errs.reduce((x, y) => x + y, 0) / errs.length;
    metric(`${spawn} uphill decel relative error (mean over ${errs.length} ticks)`, meanErr);
    metric(`${spawn} airborne ticks`, airborne);
    expect(errs.length).toBeGreaterThan(5);
    expect(Math.abs(meanErr)).toBeLessThan(0.05);
    expect(airborne).toBe(0);
    metric(`${spawn} max COM height (m)`, maxY);
    expect(maxY).toBeGreaterThan(0.6);
    // rolls back down and arrives faster at the bottom than at the apex
    run(sim, 3);
    expect(b.velKin.dot(b.fwd)).toBeLessThan(-0.5);
  });
});

describe('half pipe / bowl', () => {
  const placeOnWall = (sim: Simulation) => sim.board.place(v3(8.268, 1.0, 12), v3(0.866, 0.5, 0), v3(1, 0, 0));

  it('without pumping: peaks decrease, energy drift fully explained by logged losses', async () => {
    const sim = await makeSim('halfpipe');
    placeOnWall(sim);
    run(sim, 0.05);
    const E0 = sim.energy;
    const w0 = { ...sim.board.work };
    const ps = peaks(sim, 12);
    const un = unexplained(sim, E0, w0);
    metric('halfpipe peaks (COM y, no pump)', ps.map((p) => +p.toFixed(3)));
    metric('halfpipe unexplained energy (J, negative = damping/contact loss)', un);
    metric('halfpipe rolling loss (J)', sim.board.work.roll - w0.roll);
    expect(ps.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < ps.length; i++) expect(ps[i]).toBeLessThan(ps[i - 1]);
    expect(un).toBeLessThan(0.01 * E0); // never gains unexplained energy
    expect(Math.abs(un)).toBeLessThan(0.08 * E0);
  });

  it('well-timed pumping adds bounded energy; holds height that coasting loses', async () => {
    const sim = await makeSim('halfpipe');
    const b = sim.board;
    // Skilled-player bot: crouch crossing the middle of the flat, extend climbing the transition.
    const bot: Script = () => {
      const mid = Math.abs(b.com.x - 12) < 1.0;
      const climbing = b.velKin.y > 0.2 && b.curvature > 0.25;
      if (mid) return { held: ['pump'] };
      if (b.crouching && !climbing) return { held: ['pump'] };
      return {};
    };
    placeOnWall(sim);
    const pumps: number[] = [];
    sim.events.on('Pump', (e) => pumps.push(e.work));
    const withPump = peaks(sim, 12, bot);
    placeOnWall(sim);
    const coast = peaks(sim, 12);
    metric('pump peaks', withPump.map((p) => +p.toFixed(3)));
    metric('pump works (J)', pumps.map((p) => +p.toFixed(1)));
    expect(pumps.length).toBeGreaterThanOrEqual(withPump.length - 1);
    expect(Math.max(...pumps)).toBeLessThanOrEqual(cfg.maxPumpWork + 1e-9);
    expect(withPump[withPump.length - 1]).toBeGreaterThan(coast[Math.min(coast.length, withPump.length) - 1] + 0.2);
  });

  it('pump spam on flat ground and in the air adds nothing', async () => {
    const sim = await makeSim('flat');
    run(sim, 3, () => ({ held: ['push'] }));
    const w0 = sim.board.pumpWork;
    run(sim, 3, (t) => ({ held: Math.floor(t / 0.25) % 2 === 0 ? ['pump'] : [] }));
    metric('flat pump spam work (J)', sim.board.pumpWork - w0);
    expect(sim.board.pumpWork - w0).toBe(0);
  });
});

describe('quarter pipe lip', () => {
  it('low speed: smooth supported ascent, natural stall and rollback (fakie), no launch', async () => {
    const sim = await makeSim('start');
    const b = sim.board;
    run(sim, 2.2, () => ({ held: ['push'] }));
    let maxY = 0, airborne = 0, maxLoad = 0;
    run(sim, 8, () => ({}), () => {
      maxY = Math.max(maxY, b.com.y);
      if (b.state === 'Airborne') airborne++;
      maxLoad = Math.max(maxLoad, b.load / (cfg.mass * cfg.gravity));
    });
    metric('qp low-speed max COM height (m)', maxY);
    metric('qp low-speed max load factor', maxLoad);
    expect(maxY).toBeGreaterThan(0.6);
    expect(maxY).toBeLessThan(2.0);
    expect(airborne).toBe(0);
    expect(b.velKin.z).toBeLessThan(0); // came back down
  });

  it('high speed: launches along the lip tangent (vertical), returns into the transition', async () => {
    const sim = await makeSim('start');
    const b = sim.board;
    b.place(v3(0, 0, 26), v3(0, 1, 0), v3(0, 0, 1), v3(0, 0, 8.5));
    let takeoffVel: Vector3 | null = null;
    sim.events.on('Takeoff', () => (takeoffVel ??= b.vel.clone()));
    let landed = 0;
    sim.events.on('Land', () => landed++);
    let maxY = 0;
    run(sim, 4, () => ({}), () => (maxY = Math.max(maxY, b.com.y)));
    expect(takeoffVel).not.toBeNull();
    const horiz = Math.abs(takeoffVel!.z) / takeoffVel!.length();
    metric('qp takeoff horizontal fraction of velocity', horiz);
    metric('qp air max COM height (m)', maxY);
    metric('qp lands', landed);
    expect(horiz).toBeLessThan(0.2);
    expect(maxY).toBeGreaterThan(2.1);
    expect(landed).toBeGreaterThanOrEqual(1);
    expect(b.grounded).toBe(true);
  });

  it('spine: transfers over the apex at speed and lands on the far side', async () => {
    const sim = await makeSim('spine');
    const b = sim.board;
    b.place(v3(19, 0, 10), v3(0, 1, 0), v3(1, 0, 0), v3(8, 0, 0));
    run(sim, 3);
    metric('spine final x', b.com.x);
    expect(b.com.x).toBeGreaterThan(26);
    expect(b.grounded).toBe(true);
  });
});

describe('collision', () => {
  it('no tunnelling through a 0.6 m wall at the soft speed cap', async () => {
    const sim = await makeSim('start');
    const b = sim.board;
    b.place(v3(24, 0, 19), v3(0, 1, 0), v3(1, 0, 0), v3(cfg.softSpeedCap, 0, 0));
    let maxX = -Infinity;
    run(sim, 1.5, () => ({}), () => (maxX = Math.max(maxX, b.com.x)));
    metric('wall test max COM x (wall at 30.0)', maxX);
    expect(maxX).toBeLessThan(30.0);
  });

  it('out-of-bounds resets through the reset pipeline', async () => {
    const sim = await makeSim('start');
    let resets = 0;
    sim.events.on('Reset', (e) => e.reason === 'outOfBounds' && resets++);
    sim.board.place(v3(0, -20, 0), v3(0, 1, 0), v3(0, 0, 1));
    run(sim, 0.1);
    expect(resets).toBe(1);
    expect(sim.board.com.y).toBeGreaterThan(0);
  });
});

describe('state machine', () => {
  it('Spawn -> Grounded <-> Crouched; Grounded -> Airborne -> Grounded with events', async () => {
    const sim = await makeSim('start');
    const seq: string[] = [];
    sim.events.on('StateChange', (e) => seq.push(`${e.from}>${e.to}`));
    run(sim, 0.2);
    run(sim, 0.3, () => ({ held: ['pump'] }));
    run(sim, 0.2);
    sim.board.place(v3(0, 0, 26), v3(0, 1, 0), v3(0, 0, 1), v3(0, 0, 8.5));
    run(sim, 4);
    metric('state sequence', seq);
    expect(seq.slice(0, 3)).toEqual(['Spawn>Grounded', 'Grounded>Crouched', 'Crouched>Grounded']);
    expect(seq).toContain('Grounded>Airborne');
    expect(seq).toContain('Airborne>Grounded');
  });
});
