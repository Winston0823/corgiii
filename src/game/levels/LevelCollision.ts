import { RAPIER, Groups, interaction } from '../physics/PhysicsWorld';
import type { RailData } from '../skate/Rails';

/** Sidecar collision data exported from Blender (assets-source/blender/build_lab.py). */
export interface LevelCollisionData {
  version: number;
  meshes: Array<{
    id: string;
    surface: string;
    positions: number[];
    indices: number[];
    /** 3 corner normals per triangle (9 floats), sharp edges preserved. */
    cornerNormals: number[];
  }>;
  spawns: Array<{ id: string; position: [number, number, number]; forward: [number, number, number] }>;
  resetBelowY: number;
  rails?: RailData[];
  /** Optional challenge courses (P6): ordered checkpoints, fall height, par times. */
  courses?: CourseData[];
  /** Authored skate lines (polylines) used by test bots and hints. */
  lines?: Record<string, Array<[number, number, number]>>;
}

export interface CourseData {
  id: string;
  name: string;
  checkpoints: Array<{ id: string; order: number; position: [number, number, number]; forward: [number, number, number]; radius: number }>;
  /** Deck height below which a running rider has fallen off the course. */
  fallY: number;
  parTimes: { gold: number; silver: number; bronze: number };
  marks?: { ollies: Array<[number, number, number]>; grinds: Array<[number, number, number]> };
}

export interface StaticMeshInfo {
  id: string;
  surface: string;
  positions: Float32Array;
  indices: Uint32Array;
  cornerNormals: Float32Array;
  faceNormals: Float32Array;
  grid: Map<number, number[]>;
}

/** Uniform-grid cell size (m) for the triangle lookup hash. */
const CELL = 1.0;
const cellKey = (x: number, y: number, z: number) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);

/** Builds fixed trimesh colliders and keeps triangle data for smooth-normal lookups. */
export class LevelCollision {
  readonly byCollider = new Map<number, StaticMeshInfo>();
  private colliders: RAPIER.Collider[] = [];

  constructor(
    private readonly world: RAPIER.World,
    readonly data: LevelCollisionData,
  ) {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    for (const m of data.meshes) {
      const info: StaticMeshInfo = {
        id: m.id,
        surface: m.surface,
        positions: new Float32Array(m.positions),
        indices: new Uint32Array(m.indices),
        cornerNormals: new Float32Array(m.cornerNormals),
        faceNormals: new Float32Array(m.indices.length),
        grid: new Map(),
      };
      buildTriangleIndex(info);
      // No FIX_INTERNAL_EDGES: it merges/reorders vertex data; the board is supported by
      // probes (not collider contact), and the ball only touches walls/edges on impact.
      const desc = RAPIER.ColliderDesc.trimesh(info.positions, info.indices)
        .setFriction(0)
        .setRestitution(0)
        .setCollisionGroups(interaction(Groups.WORLD, Groups.PLAYER | Groups.WORLD));
      const col = world.createCollider(desc, body);
      this.byCollider.set(col.handle, info);
      this.colliders.push(col);
    }
  }

  spawn(id: string) {
    return this.data.spawns.find((s) => s.id === id) ?? this.data.spawns[0];
  }

  /**
   * Smooth support normal at hit point p on a collider: finds the hit triangle with our
   * own spatial hash (Rapier 0.21 reports featureId 0 for trimesh rays, verified in
   * tests/unit/levelCollision.test.ts), then interpolates Blender corner normals
   * barycentrically. Sharp edges stay sharp because corner normals are split there.
   * Returns false when no matching triangle is found (caller keeps the raw normal).
   */
  smoothNormal(colliderHandle: number, rawNormal: { x: number; y: number; z: number }, px: number, py: number, pz: number, out: { x: number; y: number; z: number }): boolean {
    const info = this.byCollider.get(colliderHandle);
    if (!info) return false;
    const tri = findTriangle(info, px, py, pz, rawNormal);
    if (tri < 0) return false;
    const P = info.positions;
    const i0 = info.indices[tri * 3] * 3, i1 = info.indices[tri * 3 + 1] * 3, i2 = info.indices[tri * 3 + 2] * 3;
    const ax = P[i0], ay = P[i0 + 1], az = P[i0 + 2];
    const v0x = P[i1] - ax, v0y = P[i1 + 1] - ay, v0z = P[i1 + 2] - az;
    const v1x = P[i2] - ax, v1y = P[i2 + 1] - ay, v1z = P[i2 + 2] - az;
    const v2x = px - ax, v2y = py - ay, v2z = pz - az;
    const d00 = v0x * v0x + v0y * v0y + v0z * v0z;
    const d01 = v0x * v1x + v0y * v1y + v0z * v1z;
    const d11 = v1x * v1x + v1y * v1y + v1z * v1z;
    const d20 = v2x * v0x + v2y * v0y + v2z * v0z;
    const d21 = v2x * v1x + v2y * v1y + v2z * v1z;
    const den = d00 * d11 - d01 * d01;
    if (Math.abs(den) < 1e-12) return false;
    let v = (d11 * d20 - d01 * d21) / den;
    let w = (d00 * d21 - d01 * d20) / den;
    v = Math.min(1, Math.max(0, v));
    w = Math.min(1, Math.max(0, w));
    const u = Math.max(0, 1 - v - w);
    const N = info.cornerNormals, n = tri * 9;
    const x = u * N[n] + v * N[n + 3] + w * N[n + 6];
    const y = u * N[n + 1] + v * N[n + 4] + w * N[n + 7];
    const z = u * N[n + 2] + v * N[n + 5] + w * N[n + 8];
    const len = Math.hypot(x, y, z);
    if (len < 1e-6) return false;
    out.x = x / len;
    out.y = y / len;
    out.z = z / len;
    return true;
  }

  /** Rail tubes and their posts block the body but are never wheel support. */
  isRail(colliderHandle: number): boolean {
    const id = this.byCollider.get(colliderHandle)?.id ?? '';
    return id.startsWith('rail_') || id.startsWith('post_');
  }

  surfaceOf(colliderHandle: number): string {
    return this.byCollider.get(colliderHandle)?.surface ?? 'concrete';
  }

  dispose(): void {
    for (const c of this.colliders) this.world.removeCollider(c, false);
    this.colliders = [];
    this.byCollider.clear();
  }
}

function buildTriangleIndex(info: StaticMeshInfo): void {
  const P = info.positions, I = info.indices, F = info.faceNormals;
  for (let t = 0; t < I.length / 3; t++) {
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    F[t * 3] = nx; F[t * 3 + 1] = ny; F[t * 3 + 2] = nz;
    const x0 = Math.floor(Math.min(P[a], P[b], P[c]) / CELL), x1 = Math.floor(Math.max(P[a], P[b], P[c]) / CELL);
    const y0 = Math.floor(Math.min(P[a + 1], P[b + 1], P[c + 1]) / CELL), y1 = Math.floor(Math.max(P[a + 1], P[b + 1], P[c + 1]) / CELL);
    const z0 = Math.floor(Math.min(P[a + 2], P[b + 2], P[c + 2]) / CELL), z1 = Math.floor(Math.max(P[a + 2], P[b + 2], P[c + 2]) / CELL);
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        for (let z = z0; z <= z1; z++) {
          const k = cellKey(x, y, z);
          let list = info.grid.get(k);
          if (!list) info.grid.set(k, (list = []));
          list.push(t);
        }
  }
}

/** Triangle containing p whose face normal matches the hit normal (either winding). */
function findTriangle(info: StaticMeshInfo, px: number, py: number, pz: number, n: { x: number; y: number; z: number }): number {
  const list = info.grid.get(cellKey(Math.floor(px / CELL), Math.floor(py / CELL), Math.floor(pz / CELL)));
  if (!list) return -1;
  const P = info.positions, I = info.indices, F = info.faceNormals;
  let best = -1;
  let bestErr = 2e-3;
  for (const t of list) {
    const fx = F[t * 3], fy = F[t * 3 + 1], fz = F[t * 3 + 2];
    if (Math.abs(fx * n.x + fy * n.y + fz * n.z) < 0.995) continue;
    const a = I[t * 3] * 3;
    const plane = Math.abs((px - P[a]) * fx + (py - P[a + 1]) * fy + (pz - P[a + 2]) * fz);
    if (plane > bestErr) continue;
    if (!insideTriangle(P, I, t, px, py, pz, fx, fy, fz)) continue;
    best = t;
    bestErr = plane;
  }
  return best;
}

function insideTriangle(P: Float32Array, I: Uint32Array, t: number, px: number, py: number, pz: number, nx: number, ny: number, nz: number): boolean {
  const eps = -1e-4;
  for (let e = 0; e < 3; e++) {
    const a = I[t * 3 + e] * 3, b = I[t * 3 + ((e + 1) % 3)] * 3;
    const ex = P[b] - P[a], ey = P[b + 1] - P[a + 1], ez = P[b + 2] - P[a + 2];
    const wx = px - P[a], wy = py - P[a + 1], wz = pz - P[a + 2];
    const cx = ey * wz - ez * wy, cy = ez * wx - ex * wz, cz = ex * wy - ey * wx;
    const len = Math.hypot(ex, ey, ez) || 1;
    if ((cx * nx + cy * ny + cz * nz) / len < eps) return false;
  }
  return true;
}
