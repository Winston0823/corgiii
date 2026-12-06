/**
 * Camera fixtures (spec §13): no terrain clipping, line of sight to the rider, horizon stable
 * during flips/spins, no sudden 180 when riding fakie, landing kept in view, orbit returns.
 * Headless: real Simulation + ChaseCamera (no renderer needed).
 */
import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3, Frustum, Matrix4 } from 'three';
import { labData, run, v3, type Script } from '../helpers/sim';
import { Simulation } from '../../src/game/core/Simulation';
import { ChaseCamera } from '../../src/game/camera/ChaseCamera';
import { RAPIER, Groups, interaction } from '../../src/game/physics/PhysicsWorld';

const UP = new Vector3(0, 1, 0);
const metric = (n: string, v: unknown) => console.log(`[metric] ${n}: ${JSON.stringify(v)}`);

async function rig() {
  const sim = await Simulation.create(labData(), { spawnId: 'start' });
  const cam = new PerspectiveCamera(60, 16 / 9, 0.05, 400);
  const chase = new ChaseCamera(cam, sim.physics.world);
  return { sim, cam, chase };
}

interface Stats { minClear: number; blocked: number; maxRoll: number; maxYawStep: number; outOfView: number; frames: number }

function drive(sim: Simulation, cam: PerspectiveCamera, chase: ChaseCamera, seconds: number, script: Script = () => ({}), orbit = () => [0, 0] as [number, number]): Stats {
  const w = sim.physics.world;
  const groups = interaction(Groups.PLAYER, Groups.WORLD);
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
  const st: Stats = { minClear: Infinity, blocked: 0, maxRoll: 0, maxYawStep: 0, outOfView: 0, frames: 0 };
  let prevYaw: number | null = null;
  const fr = new Frustum(), m = new Matrix4();
  run(sim, seconds, script, () => {
    const b = sim.board;
    const [oy, op] = orbit();
    chase.update({ riderPos: b.com, velocity: b.velKin, boardFwd: b.fwd, supportNormal: b.supportNormal, airborne: b.state === 'Airborne' || b.state === 'Grinding', orbitYaw: oy, orbitPitch: op, recenter: false, dt: sim.dt });
    const p = cam.position;
    const proj = w.projectPoint({ x: p.x, y: p.y, z: p.z }, true, undefined, groups, undefined, b.body);
    if (proj) st.minClear = Math.min(st.minClear, Math.hypot(p.x - proj.point.x, p.y - proj.point.y, p.z - proj.point.z));
    const d = new Vector3().subVectors(p, b.com);
    const len = d.length();
    d.normalize();
    ray.origin = { x: b.com.x, y: b.com.y, z: b.com.z };
    ray.dir = { x: d.x, y: d.y, z: d.z };
    if (w.castRay(ray, len, true, undefined, groups, undefined, b.body)) st.blocked++;
    const right = new Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    st.maxRoll = Math.max(st.maxRoll, Math.abs(Math.asin(Math.max(-1, Math.min(1, right.y)))));
    const fwd = new Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const yaw = Math.atan2(fwd.x, fwd.z);
    if (prevYaw !== null) st.maxYawStep = Math.max(st.maxYawStep, Math.abs(Math.atan2(Math.sin(yaw - prevYaw), Math.cos(yaw - prevYaw))));
    prevYaw = yaw;
    cam.updateMatrixWorld();
    fr.setFromProjectionMatrix(m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    if (!fr.containsPoint(b.com)) st.outOfView++;
    st.frames++;
  });
  return st;
}

describe('camera fixtures', () => {
  it('quarter pipe air + rollback: no clipping, rider visible, horizon level', async () => {
    const { sim, cam, chase } = await rig();
    sim.board.place(v3(0, 0, 22), UP, v3(0, 0, 1), v3(0, 0, 8.5));
    const st = drive(sim, cam, chase, 5);
    metric('camera QP', st);
    expect(st.minClear).toBeGreaterThan(0.1);
    expect(st.blocked).toBe(0);
    expect(st.maxRoll).toBeLessThan(1e-3);
    expect(st.outOfView).toBe(0);
  });

  it('bowl and half pipe laps: never tunnels into the transitions', async () => {
    const { sim, cam, chase } = await rig();
    sim.board.place(v3(-26, -1.78, 42), UP, v3(1, 0, 0.3), v3(6, 0, 1.8));
    const bowl = drive(sim, cam, chase, 6, () => ({ steer: 0.35 }));
    chase.snap();
    sim.board.place(v3(8.268, 1.0, 12), v3(0.866, 0.5, 0), v3(1, 0, 0));
    const hp = drive(sim, cam, chase, 6);
    metric('camera bowl', bowl);
    metric('camera halfpipe', hp);
    for (const st of [bowl, hp]) {
      expect(st.minClear).toBeGreaterThan(0.1);
      expect(st.blocked).toBe(0);
      expect(st.outOfView).toBe(0);
    }
  });

  it('kickflip + 180 spin: horizon stays level; riding fakie never flips the view', async () => {
    const { sim, cam, chase } = await rig();
    sim.board.place(v3(-30, 0, 0), UP, v3(1, 0, 0), v3(5, 0, 0));
    const b = sim.board;
    const st = drive(sim, cam, chase, 4, (t) => {
      if (t < 0.25) return { held: ['ollie'] };
      if (t < 0.32) return { held: ['flip', 'left'] };
      if (b.state === 'Airborne' && Math.abs(b.tricks.yaw) < Math.PI * 0.68) return { held: ['spinLeft'] };
      return {};
    });
    metric('camera flip+spin+fakie', st);
    expect(st.maxRoll).toBeLessThan(1e-3);
    // fakie: the follow heading may swing round, but never faster than the profile rate limit
    expect(st.maxYawStep).toBeLessThan(2.4 / 60 + 0.02);
  });

  it('manual orbit holds during the grace period, then eases back behind the rider', async () => {
    const { sim, cam, chase } = await rig();
    sim.board.place(v3(-30, 0, 0), UP, v3(1, 0, 0), v3(5, 0, 0));
    let t = 0;
    drive(sim, cam, chase, 0.5, () => ({}), () => (t++ < 10 ? [0.1, 0] : [0, 0]));
    const held = chase.orbitYaw;
    drive(sim, cam, chase, 1.0);
    const stillHeld = chase.orbitYaw;
    drive(sim, cam, chase, 3);
    metric('orbit yaw: after input, during grace, after return', [held, stillHeld, chase.orbitYaw]);
    expect(Math.abs(held)).toBeGreaterThan(0.9);
    expect(Math.abs(stillHeld - held)).toBeLessThan(1e-6);
    expect(Math.abs(chase.orbitYaw)).toBeLessThan(0.05);
  });

  it('camera beside a wall pulls in instead of clipping', async () => {
    const { sim, cam, chase } = await rig();
    // rolling slowly along the platform's side wall (x = 30), camera wants to swing over it
    sim.board.place(v3(29.6, 0, 26), UP, v3(0, 0, -1), v3(0, 0, -2.5));
    const st = drive(sim, cam, chase, 3, () => ({}), () => [0, 0]);
    chase.orbitYaw = -1.3; // look from the wall side
    const st2 = drive(sim, cam, chase, 1);
    metric('camera wall', [st, st2]);
    expect(Math.min(st.minClear, st2.minClear)).toBeGreaterThan(0.08);
    expect(st.blocked + st2.blocked).toBe(0);
  });
});
