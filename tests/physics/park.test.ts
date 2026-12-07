/**
 * P6 park validation (spec §8, §13): the Blender park rides with the real board motor and
 * ordinary inputs. Spawns settle, the authored lines (terrace ramp, snake run, Sky Garden
 * course) are completed by a line-following bot, transitions have no seam pops, rails capture.
 * [metric] lines feed TEST_REPORT.md.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Simulation } from '../../src/game/core/Simulation';
import type { LevelCollisionData } from '../../src/game/levels/LevelCollision';
import { physicsConfig as cfg } from '../../src/config/physics';
import { run, v3 } from '../helpers/sim';
import { followLine } from '../helpers/bot';
import { RAPIER } from '../../src/game/physics/PhysicsWorld';

type ParkData = LevelCollisionData & {
  lines: Record<string, Array<[number, number, number]>>;
  courses: Array<{ id: string; checkpoints: Array<{ id: string; position: [number, number, number] }>; parTimes: Record<string, number>; marks: { ollies: Array<[number, number, number]>; grinds: Array<[number, number, number]> } }>;
};
const park = (): ParkData => JSON.parse(readFileSync(fileURLToPath(new URL('../../public/assets/levels/park.collision.json', import.meta.url)), 'utf8'));
const metric = (name: string, value: unknown) => console.log(`[metric] park ${name}: ${typeof value === 'number' ? value.toFixed(4) : JSON.stringify(value)}`);
const UP = new Vector3(0, 1, 0);

/** Is the ground `seconds` of travel ahead curving up (a transition)? Bot sensing only. */
function transitionAhead(s: Simulation, seconds: number): boolean {
  const b = s.board;
  const v = b.velKin.clone().setY(0);
  const ahead = b.com.clone().addScaledVector(v, seconds);
  const hit = s.physics.world.castRayAndGetNormal(new RAPIER.Ray({ x: ahead.x, y: b.com.y + 0.5, z: ahead.z }, { x: 0, y: -1, z: 0 }), 3, true, undefined, undefined, undefined, b.body);
  return !!hit && hit.normal.y < 0.97;
}

function recorder(s: Simulation) {
  const log: Record<string, Array<Record<string, unknown>>> = {};
  for (const k of ['Takeoff', 'Land', 'Bail', 'RailEnter', 'RailExit'] as const) {
    log[k] = [];
    s.events.on(k, (e) => log[k].push(e as unknown as Record<string, unknown>));
  }
  return log;
}

/** Largest per-tick change of the support normal while grounded (deg): seam/facet pops. */
function normalWatch(s: Simulation) {
  const prev = new Vector3(0, 1, 0);
  let worst = 0;
  let was = false;
  // A drop-in pivots the board from deck to wall on purpose: not a seam.
  s.events.on('DropIn', () => (was = false));
  return {
    tick() {
      const b = s.board;
      const g = b.state === 'Grounded' || b.state === 'Crouched';
      if (g && was && !s.board.droppingIn) worst = Math.max(worst, (prev.angleTo(b.supportNormal) * 180) / Math.PI);
      prev.copy(b.supportNormal);
      was = g;
    },
    get worst() { return worst; },
  };
}

describe('park', () => {
  const data = park();

  it('every spawn settles grounded and still', async () => {
    for (const sp of data.spawns) {
      const s = await Simulation.create(data, { spawnId: sp.id });
      run(s, 1.5);
      const b = s.board;
      expect(b.state, sp.id).toBe('Grounded');
      expect(b.velKin.length(), sp.id).toBeLessThan(0.02);
      expect(Math.abs(b.com.y - (sp.position[1] + cfg.rideHeight)), sp.id).toBeLessThan(0.03);
      s.dispose();
    }
    metric('spawns', data.spawns.map((s) => s.id));
  });

  it('push-up ramp from the plaza reaches the terrace (4 m)', async () => {
    const s = await Simulation.create(data, { spawnId: 'plaza' });
    s.board.place(v3(-6, 0, 0), UP, v3(-1, 0, 0));
    const log = recorder(s);
    const r = followLine(s, data.lines.terrace_ramp, { targetSpeed: 6 });
    metric('terrace ramp', { seconds: r.seconds, maxErr: r.maxLateralError, states: r.states });
    expect(r.finished).toBe(true);
    expect(s.board.com.y).toBeGreaterThan(4.2);
    expect(log.Bail.length).toBe(0);
  });

  it('snake run: terrace to plaza by carving only (no pushing needed after the drop), no seam pops', async () => {
    const s = await Simulation.create(data, { spawnId: 'terrace' });
    const w = normalWatch(s);
    const log = recorder(s);
    let maxSpeed = 0;
    const line: Array<[number, number, number]> = [[-48, 4, -10], ...data.lines.snake];
    const r = followLine(s, line, { targetSpeed: 3, onTick: () => { w.tick(); maxSpeed = Math.max(maxSpeed, s.board.velKin.length()); } });
    metric('snake run', { seconds: r.seconds, maxErr: r.maxLateralError, states: r.states, maxSpeed, worstNormalStepDeg: w.worst });
    expect(r.finished).toBe(true);
    expect(log.Bail.length).toBe(0);
    expect(r.states.Airborne ?? 0).toBeLessThan(6);
    expect(w.worst).toBeLessThan(8);
    expect(r.maxLateralError).toBeLessThan(2);
  });

  it('Sky Garden course: bot clears gaps, the rail bridge and the kicker within the gold par', async () => {
    const course = data.courses[0];
    const s = await Simulation.create(data, { spawnId: 'course_start' });
    const log = recorder(s);
    const passed = new Set<string>();
    let minYAfterStart = Infinity;
    const r = followLine(s, data.lines.course, {
      targetSpeed: 6,
      ollies: course.marks.ollies.map((at) => ({ at, radius: 0.8 })),
      grinds: course.marks.grinds.map((at) => ({ at, radius: 3 })),
      onTick: () => {
        for (const cp of course.checkpoints) if (s.board.com.distanceTo(new Vector3(...cp.position)) < 2.6) passed.add(cp.id);
        if (passed.has('start')) minYAfterStart = Math.min(minYAfterStart, s.board.com.y);
      },
    });
    metric('course', { seconds: r.seconds, states: r.states, rails: log.RailEnter.map((e) => e.railId), checkpoints: [...passed], par: course.parTimes });
    expect(r.finished).toBe(true);
    expect(minYAfterStart).toBeGreaterThan(0.6); // never fell to the ground after the start bank
    expect([...passed]).toEqual(course.checkpoints.map((c) => c.id));
    expect(log.RailEnter.map((e) => e.railId)).toContain('rail_course_bridge');
    expect(log.Bail.length).toBe(0);
    expect(r.seconds).toBeLessThan(course.parTimes.gold);
    // The in-game tracker agrees: timed run, gold medal, best time stored.
    const fin = s.course!.hud();
    metric('course tracker', fin);
    expect(fin.state).toBe('finished');
    expect(fin.medal).toBe('gold');
    expect(fin.best).toBeCloseTo(fin.time, 6);
  });

  it('course: falling off respawns at the last checkpoint with the clock running; R does the same', async () => {
    const s = await Simulation.create(data, { spawnId: 'course_start' });
    const course = data.courses[0];
    const respawns: string[] = [];
    s.events.on('CourseRespawn', (e) => respawns.push(e.checkpointId));
    // Ride to the start checkpoint, then steer straight off the side of P0.
    followLine(s, data.lines.course.slice(0, 2), { targetSpeed: 4, finishRadius: 1.0 });
    expect(s.course!.state).toBe('running');
    run(s, 3, () => ({ steer: 1, held: ['push'] }));
    expect(respawns[0]).toBe('start');
    const start = new Vector3(...course.checkpoints[0].position);
    expect(s.board.com.distanceTo(start.clone().setY(start.y + cfg.rideHeight))).toBeLessThan(3);
    expect(s.course!.time).toBeGreaterThan(1);
    const r0 = respawns.length;
    run(s, 0.5, () => ({ held: ['reset'] }));
    expect(s.course!.state).toBe('running');
    metric('course fall', { respawns, time: s.course!.time });
    expect(respawns.length).toBe(r0); // reset is not a fall event, but goes to the checkpoint
    expect(Math.hypot(s.board.com.x - start.x, s.board.com.z - start.z)).toBeLessThan(0.1);
  });

  it.each([
    ['pool', v3(0, 0, 30.5), v3(0, 0, -1), 2.2],
    ['mini bowl', v3(-26, 0, 29.5), v3(0, 0, -1), 1.6],
    ['mini ramp', v3(30.3, 1.643, 22), v3(-1, 0, 0), 1.643],
  ])('%s: drop in, pumped passes keep height, no seam pops, no bails', async (name, at, fwd, depth) => {
    const s = await Simulation.create(data, { spawnId: 'plaza' });
    const b = s.board;
    b.place(at, UP, fwd, fwd.clone().multiplyScalar(2.5));
    const log = recorder(s);
    const w = normalWatch(s);
    const peaks: number[] = [];
    let prevVy = 0;
    let minY = Infinity;
    // Skilled-player pump: crouch just before the transition ahead (~0.35 s), extend climbing it.
    let drops = 0;
    s.events.on('DropIn', () => drops++);
    let pumps = 0;
    s.events.on('Pump', () => pumps++);
    run(s, 14, () => {
      const climbing = b.velKin.y > 0.2 && b.curvature > 0.25;
      if (b.crouching && !climbing) return { held: ['pump'] };
      if (b.state === 'Grounded' && b.supportNormal.y > 0.97 && transitionAhead(s, 0.35)) return { held: ['pump'] };
      return {};
    }, () => {
      w.tick();
      minY = Math.min(minY, b.com.y);
      const vy = b.velKin.y;
      if (prevVy > 0 && vy <= 0 && b.com.y > minY + 0.5) peaks.push(+b.com.y.toFixed(2));
      prevVy = vy;
    });
    metric(name, { drops, pumps, peaks, bottom: minY, worstNormalStepDeg: w.worst, bails: log.Bail.length, takeoffs: log.Takeoff.length });
    expect(drops).toBe(1); // rolled in over the coping, did not fall in
    expect(minY).toBeLessThan(at.y - depth + cfg.rideHeight + 0.15); // actually reached the bottom
    expect(log.Bail.length).toBe(0);
    expect(peaks.length).toBeGreaterThanOrEqual(4);
    expect(pumps).toBeGreaterThanOrEqual(peaks.length - 1);
    // Same drop-in, coasting: pumping must hold height that coasting loses.
    const c = await Simulation.create(data, { spawnId: 'plaza' });
    c.board.place(at, UP, fwd, fwd.clone().multiplyScalar(2.5));
    const coast: number[] = [];
    let pv = 0, cmin = Infinity;
    run(c, 14, () => ({}), () => {
      cmin = Math.min(cmin, c.board.com.y);
      if (pv > 0 && c.board.velKin.y <= 0 && c.board.com.y > cmin + 0.5) coast.push(+c.board.com.y.toFixed(2));
      pv = c.board.velKin.y;
    });
    const k = Math.min(peaks.length, coast.length) - 1;
    metric(name + ' coast peaks', coast);
    expect(peaks[k]).toBeGreaterThan(coast[k] + 0.1);
    expect(w.worst).toBeLessThan(8);
  });

  it.each([
    ['rail_flatbar', v3(8, 0, -4), v3(0, 0, -1), (b: Vector3) => b.z < -8.2],
    ['rail_handrail_9', v3(9, 0.8, -35.5), v3(0, 0, 1), (b: Vector3) => b.z > -31.8],
    ['ledge_long', v3(-19, 0, -26.45), v3(1, 0, 0), (b: Vector3) => b.x > -15.9],
    ['funbox_ledge', v3(-2.9, 0.6, -19.5), v3(1, 0, 0), (b: Vector3) => b.x > -2.6, 4], // rolling on the funbox top
  ])('%s: ollie up and lock in', async (railId, at, fwd, popWhen, speed = 5) => {
    const s = await Simulation.create(data, { spawnId: 'plaza' });
    const b = s.board;
    b.place(at, UP, fwd, fwd.clone().multiplyScalar(speed as number));
    const log = recorder(s);
    let popAt = -1;
    run(s, 3, (t) => {
      if (popAt < 0 && popWhen(b.com)) popAt = t;
      return { held: popAt >= 0 && t - popAt < 0.18 ? ['ollie'] : [] };
    });
    metric(railId, { enters: log.RailEnter.map((e) => [e.railId, e.grind]), exits: log.RailExit.map((e) => e.reason), bails: log.Bail.length, lands: log.Land.map((e) => e.quality) });
    expect(log.RailEnter.map((e) => e.railId)).toContain(railId);
    expect(log.Bail.length).toBe(0);
  });

  it('pool coping is a grindable rail along the lip', async () => {
    const s = await Simulation.create(data, { spawnId: 'plaza' });
    const b = s.board;
    // Straight +x side of the pool (x = 9), rolling along +z just above the lip.
    b.place(v3(9.15, 0.05, 19.5), UP, v3(0, 0, 1), v3(0, -0.3, 4));
    const log = recorder(s);
    run(s, 1.5, () => ({ held: ['grind'] }));
    metric('coping', { enters: log.RailEnter.map((e) => [e.railId, e.grind]), exits: log.RailExit.map((e) => e.reason) });
    expect(log.RailEnter[0]?.railId).toBe('rail_coping_pool');
  });

  it('falling out of the world resets to the spawn', async () => {
    const s = await Simulation.create(data, { spawnId: 'plaza' });
    s.board.place(v3(0, 0, 90), UP, v3(0, 0, 1));
    let resets = 0;
    s.events.on('Reset', () => resets++);
    run(s, 6);
    expect(resets).toBe(1);
    expect(s.board.com.distanceTo(v3(0, cfg.rideHeight, -2))).toBeLessThan(0.1);
  });
});

describe('park collision data', () => {
  it('every sky-visible collision face is wound to point up (smooth normals agree with the surface)', async () => {
    const data = park();
    const s = await Simulation.create(data, { spawnId: 'plaza' });
    const world = s.physics.world;
    s.board.place(v3(0, -50, 0), UP, v3(0, 0, 1)); // keep the rider out of the way
    world.step();
    const bad: string[] = [];
    let checked = 0;
    for (const m of data.meshes) {
      const P = m.positions, I = m.indices;
      for (let t = 0; t < I.length; t += 3) {
        const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
        const e1 = v3(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]);
        const e2 = v3(P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]);
        const n = e1.clone().cross(e2);
        if (n.length() < 1e-8) continue;
        n.normalize();
        if (Math.abs(n.y) < 0.1) continue;
        const cx = (P[a] + P[b] + P[c]) / 3, cy = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, cz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
        const ray = new RAPIER.Ray({ x: cx, y: 60, z: cz }, { x: 0, y: -1, z: 0 });
        const hit = world.castRay(ray, 200, true, undefined, undefined, undefined, s.board.body);
        if (!hit || Math.abs(60 - hit.timeOfImpact - cy) > 2e-3) continue; // something else is on top
        checked++;
        if (n.y < 0) bad.push(`${m.id}@${cx.toFixed(1)},${cy.toFixed(1)},${cz.toFixed(1)}`);
      }
    }
    metric('sky-visible faces checked', checked);
    expect(checked).toBeGreaterThan(5000);
    expect(bad.slice(0, 10)).toEqual([]);
  });
});
