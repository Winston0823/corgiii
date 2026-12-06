import { Vector3 } from 'three';
import { RAPIER, Groups, interaction } from '../physics/PhysicsWorld';
import type { LevelCollision } from '../levels/LevelCollision';

export interface Probe {
  /** Board-local offset from the centre of mass: x lateral (+left), z forward. */
  readonly localX: number;
  readonly localZ: number;
  readonly origin: Vector3;
  readonly dir: Vector3;
  hit: boolean;
  /** Valid support (hit, within reach, normal compatible with board-up). */
  support: boolean;
  distance: number;
  readonly point: Vector3;
  readonly normal: Vector3;
  readonly rawNormal: Vector3;
  surface: string;
  colliderHandle: number;
}

const makeProbe = (x: number, z: number): Probe => ({
  localX: x, localZ: z, origin: new Vector3(), dir: new Vector3(), hit: false, support: false,
  distance: Infinity, point: new Vector3(), normal: new Vector3(0, 1, 0), rawNormal: new Vector3(0, 1, 0),
  surface: 'concrete', colliderHandle: -1,
});

/**
 * Samples support under the four wheels by casting along the board's down axis
 * (predicted support-down), with an optional world-down cast for reacquisition
 * while airborne (spec §5.2). Overhead/wall hits are rejected as support.
 */
export class ContactSampler {
  readonly probes: Probe[];
  readonly worldDown: Probe;
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private readonly groups = interaction(Groups.PLAYER, Groups.WORLD);
  private tmpN = { x: 0, y: 0, z: 0 };
  /** Rails/posts are never wheel support (they still block the body collider). */
  private readonly notRail = (c: RAPIER.Collider) => !this.level.isRail(c.handle);

  constructor(
    private readonly world: RAPIER.World,
    private readonly level: LevelCollision,
    halfWheelbase: number,
    halfTrack: number,
  ) {
    this.probes = [
      makeProbe(halfTrack, halfWheelbase), // front-left
      makeProbe(-halfTrack, halfWheelbase), // front-right
      makeProbe(halfTrack, -halfWheelbase), // rear-left
      makeProbe(-halfTrack, -halfWheelbase), // rear-right
    ];
    this.worldDown = makeProbe(0, 0);
  }

  /**
   * Cast all probes. com = centre of mass; up/fwd/left = board axes (unit).
   * maxLen = ray length; minSupportDot = cos(max angle between hit normal and board up).
   */
  sample(com: Vector3, up: Vector3, fwd: Vector3, left: Vector3, maxLen: number, minSupportDot: number, exclude: RAPIER.RigidBody): number {
    let count = 0;
    for (const p of this.probes) {
      p.origin.copy(com).addScaledVector(left, p.localX).addScaledVector(fwd, p.localZ);
      p.dir.copy(up).negate();
      this.cast(p, maxLen, exclude);
      p.support = p.hit && p.normal.dot(up) >= minSupportDot;
      if (p.support) count++;
    }
    return count;
  }

  /** World-down reacquire probe from the COM (used while airborne). */
  sampleWorldDown(com: Vector3, maxLen: number, exclude: RAPIER.RigidBody): Probe {
    const p = this.worldDown;
    p.origin.copy(com);
    p.dir.set(0, -1, 0);
    this.cast(p, maxLen, exclude);
    p.support = p.hit && p.normal.y > 0.2;
    return p;
  }

  private cast(p: Probe, maxLen: number, exclude: RAPIER.RigidBody): void {
    const o = this.ray.origin, d = this.ray.dir;
    o.x = p.origin.x; o.y = p.origin.y; o.z = p.origin.z;
    d.x = p.dir.x; d.y = p.dir.y; d.z = p.dir.z;
    const hit = this.world.castRayAndGetNormal(this.ray, maxLen, true, undefined, this.groups, undefined, exclude, this.notRail);
    if (!hit || hit.timeOfImpact <= 1e-5) {
      // toi 0 means the origin is inside geometry: never treat as support from overhead/inside.
      p.hit = false;
      p.distance = Infinity;
      return;
    }
    p.hit = true;
    p.distance = hit.timeOfImpact;
    p.point.copy(p.origin).addScaledVector(p.dir, hit.timeOfImpact);
    p.rawNormal.set(hit.normal.x, hit.normal.y, hit.normal.z);
    // Faces hit from behind (overhead geometry) face away from the ray origin.
    if (p.rawNormal.dot(p.dir) > 0) {
      p.hit = false;
      p.distance = Infinity;
      return;
    }
    p.colliderHandle = hit.collider.handle;
    p.surface = this.level.surfaceOf(hit.collider.handle);
    const ok = this.level.smoothNormal(hit.collider.handle, p.rawNormal, p.point.x, p.point.y, p.point.z, this.tmpN);
    if (ok && this.tmpN.x * p.rawNormal.x + this.tmpN.y * p.rawNormal.y + this.tmpN.z * p.rawNormal.z > 0.6) {
      p.normal.set(this.tmpN.x, this.tmpN.y, this.tmpN.z);
    } else {
      p.normal.copy(p.rawNormal);
    }
  }
}
