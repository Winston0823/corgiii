import { PerspectiveCamera, Vector3 } from 'three';
import { RAPIER, Groups, interaction } from '../physics/PhysicsWorld';
import { cameraConfig as cc } from '../../config/camera';

const alpha = (dt: number, tau: number) => 1 - Math.exp(-dt / tau);

/**
 * Basic third-person chase camera for the P1 lab: follows a smoothed rider position
 * with velocity lookahead, keeps a world-up horizon (never inherits deck roll/flip),
 * and sphere-casts against the level to avoid clipping. Full P3 camera comes later.
 */
export class ChaseCamera {
  private readonly heading = new Vector3(0, 0, 1);
  private readonly target = new Vector3();
  private readonly pos = new Vector3();
  private distance: number = cc.distance;
  private initialized = false;
  private readonly t1 = new Vector3();
  private readonly t2 = new Vector3();
  private readonly origin = new Vector3();
  private readonly ball = new RAPIER.Ball(cc.collisionRadius);
  private readonly groups = interaction(Groups.PLAYER, Groups.WORLD);

  constructor(private readonly camera: PerspectiveCamera, private readonly world: RAPIER.World) {}

  snap(): void {
    this.initialized = false;
  }

  update(riderPos: Vector3, velocity: Vector3, boardFwd: Vector3, dt: number): void {
    // Heading: horizontal velocity when moving, else board heading (no sudden 180 flips:
    // heading eases with a time constant, and backwards (fakie) motion keeps camera behind the travel).
    const hv = this.t1.set(velocity.x, 0, velocity.z);
    const speed = hv.length();
    const desired = speed > cc.minSpeedForVelocityHeading ? hv.normalize() : this.t1.set(boardFwd.x, 0, boardFwd.z).normalize();
    if (desired.lengthSq() > 0.5) {
      if (!this.initialized) this.heading.copy(desired);
      else this.heading.lerp(desired, alpha(dt, cc.headingTau)).normalize();
    }
    // Horizontal-only lookahead: vertical lookahead on walls would aim into the ramp.
    const look = this.t2.set(riderPos.x + velocity.x * cc.lookAhead * 0.5, riderPos.y + cc.lookHeight, riderPos.z + velocity.z * cc.lookAhead * 0.5);
    if (!this.initialized) this.target.copy(look);
    else this.target.lerp(look, alpha(dt, cc.targetTau));

    const want = this.t1.copy(this.target).addScaledVector(this.heading, -cc.distance);
    want.y = this.target.y + cc.height - cc.lookHeight;
    // Collision: sphere cast from the rider (always in free space, unlike the lookahead
    // target which can sit inside a ramp) toward the desired position; pull in fast, ease out slowly.
    const dir = want.sub(this.target);
    const len = dir.length();
    dir.multiplyScalar(1 / Math.max(len, 1e-6));
    const o = this.origin.copy(riderPos);
    const hit = this.world.castShape(
      { x: o.x, y: o.y, z: o.z }, { x: 0, y: 0, z: 0, w: 1 },
      { x: dir.x, y: dir.y, z: dir.z }, this.ball, 0, len, false, undefined, this.groups,
    );
    const allowed = hit ? Math.max(0.6, hit.time_of_impact - 0.05) : len;
    this.distance += (allowed - this.distance) * alpha(dt, allowed < this.distance ? cc.pullInTau : cc.easeOutTau);
    if (!this.initialized) this.distance = allowed;
    const goal = this.t2.copy(this.target).addScaledVector(dir, this.distance);
    if (!this.initialized) this.pos.copy(goal);
    else this.pos.lerp(goal, alpha(dt, cc.positionTau));
    this.initialized = true;
    this.camera.position.copy(this.pos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.target);
  }
}
