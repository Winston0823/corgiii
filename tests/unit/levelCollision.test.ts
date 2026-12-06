import { describe, expect, it } from 'vitest';
import { RAPIER, initRapier } from '../../src/game/physics/PhysicsWorld';
import { LevelCollision } from '../../src/game/levels/LevelCollision';
import { labData } from '../helpers/sim';

describe('LevelCollision smooth normals', () => {
  it('Rapier 0.21 reports featureId 0 for trimesh rays (why we hash triangles ourselves)', async () => {
    await initRapier();
    const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const lvl = new LevelCollision(w, labData());
    w.step();
    const ids = [30.4, 31.0, 31.5].map((z) => w.castRayAndGetNormal(new RAPIER.Ray({ x: 0, y: 3, z }, { x: 0, y: -1, z: 0 }), 10, true)!.featureId);
    expect(ids.every((id) => id === 0)).toBe(true);
    lvl.dispose();
    w.free();
  });

  it('interpolated normal on the 2 m quarter pipe matches the analytic circle within 1°', async () => {
    await initRapier();
    const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const lvl = new LevelCollision(w, labData());
    w.step();
    let worstRaw = 0, worstSmooth = 0;
    for (let z = 30.05; z < 31.95; z += 0.037) {
      const hit = w.castRayAndGetNormal(new RAPIER.Ray({ x: 0.3, y: 3, z }, { x: 0, y: -1, z: 0 }), 10, true)!;
      const py = 3 - hit.timeOfImpact;
      // circle centre (z=30, y=2), radius 2: inward normal = (centre - p)/R
      const nz = (30 - z) / 2, ny = (2 - py) / 2;
      const l = Math.hypot(nz, ny);
      const out = { x: 0, y: 0, z: 0 };
      expect(lvl.smoothNormal(hit.collider.handle, hit.normal, 0.3, py, z, out)).toBe(true);
      const angS = Math.acos(Math.min(1, (out.y * ny + out.z * nz) / l)) * 57.3;
      const angR = Math.acos(Math.min(1, (hit.normal.y * ny + hit.normal.z * nz) / l)) * 57.3;
      worstSmooth = Math.max(worstSmooth, angS);
      worstRaw = Math.max(worstRaw, angR);
    }
    console.log(`[normals] worst raw face normal error ${worstRaw.toFixed(2)}°, smooth ${worstSmooth.toFixed(2)}°`);
    expect(worstSmooth).toBeLessThan(1);
    lvl.dispose();
    w.free();
  });
});
