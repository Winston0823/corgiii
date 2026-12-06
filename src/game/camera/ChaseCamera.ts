import { PerspectiveCamera, Vector3 } from 'three';
import { RAPIER, Groups, interaction } from '../physics/PhysicsWorld';
import { cameraConfig as cc, cameraProfiles, type CameraProfileName } from '../../config/camera';

const alpha = (dt: number, tau: number) => 1 - Math.exp(-dt / tau);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export interface CameraInput {
  riderPos: Vector3;
  velocity: Vector3;
  boardFwd: Vector3;
  supportNormal: Vector3;
  airborne: boolean;
  /** Orbit input this frame in radians (mouse delta * sensitivity, stick * rate * dt). */
  orbitYaw: number;
  orbitPitch: number;
  recenter: boolean;
  dt: number;
}

export interface CameraOptions {
  profile: CameraProfileName;
  fov: number;
  reducedMotion: boolean;
}

/**
 * Third-person chase/orbit camera (spec §6). Low-to-medium follow behind the travel line,
 * world-up horizon (never inherits deck flip or roll), velocity lookahead, landing reveal in
 * the air, time-constant damping (alpha = 1 - exp(-dt/tau)), rate-limited heading so fakie
 * never flips the view, manual orbit with a grace period, and a sphere cast from the rider so
 * it never tunnels into ramps or bowls.
 */
export class ChaseCamera {
  /** Yaw of the follow heading (rad, atan2(x, z)). */
  heading = 0;
  orbitYaw = 0;
  orbitPitch = 0;
  private sinceOrbit = Infinity;
  private recentering = false;
  private readonly target = new Vector3();
  private readonly pos = new Vector3();
  private distance = 3.5;
  private initialized = false;
  private readonly t1 = new Vector3();
  private readonly t2 = new Vector3();
  private readonly dir = new Vector3();
  private readonly ball = new RAPIER.Ball(cc.collisionRadius);
  private readonly groups = interaction(Groups.PLAYER, Groups.WORLD);
  opts: CameraOptions = { profile: 'skate', fov: cc.fov, reducedMotion: false };

  constructor(readonly camera: PerspectiveCamera, private readonly world: RAPIER.World) {}

  snap(): void {
    this.initialized = false;
    this.orbitYaw = this.orbitPitch = 0;
  }

  update(i: CameraInput): void {
    const p = cameraProfiles[this.opts.profile];
    const dt = Math.max(1e-4, i.dt);
    const hv = this.t1.set(i.velocity.x, 0, i.velocity.z);
    const hSpeed = hv.length();

    // Follow heading: travel direction on flat ground (or fast horizontal air), else hold.
    const flat = !i.airborne && i.supportNormal.y > cc.flatNormalY;
    let desired: number | null = null;
    if ((flat && hSpeed > cc.minSpeedForVelocityHeading) || (i.airborne && hSpeed > 3)) desired = Math.atan2(hv.x, hv.z);
    else if (!this.initialized) desired = Math.atan2(i.boardFwd.x, i.boardFwd.z);
    if (desired !== null) {
      if (!this.initialized) this.heading = desired;
      else {
        const diff = wrap(desired - this.heading);
        const step = Math.max(-p.maxHeadingRate * dt, Math.min(p.maxHeadingRate * dt, diff * alpha(dt, p.headingTau)));
        this.heading = wrap(this.heading + step);
      }
    }

    // Manual orbit, grace period, gradual return (not while idle: free view when stopped).
    if (i.orbitYaw !== 0 || i.orbitPitch !== 0) {
      this.orbitYaw = wrap(this.orbitYaw + i.orbitYaw);
      this.orbitPitch = Math.max(cc.orbitPitchMin, Math.min(cc.orbitPitchMax, this.orbitPitch + i.orbitPitch));
      this.sinceOrbit = 0;
      this.recentering = false;
    } else this.sinceOrbit += dt;
    if (i.recenter) this.recentering = true;
    const moving = i.velocity.length() > 1.5;
    if (this.recentering || (moving && this.sinceOrbit > cc.orbitGrace)) {
      const k = alpha(dt, this.recentering ? cc.recenterTau : cc.orbitReturnTau);
      this.orbitYaw -= this.orbitYaw * k;
      this.orbitPitch -= this.orbitPitch * k;
      if (Math.abs(this.orbitYaw) < 1e-3 && Math.abs(this.orbitPitch) < 1e-3) this.recentering = false;
    }

    // Look target: rider + horizontal lookahead; in the air, part-way along the ballistic path
    // so the landing area stays in view.
    const look = this.t2.set(
      i.riderPos.x + i.velocity.x * p.lookAhead * 0.5,
      i.riderPos.y + p.lookHeight,
      i.riderPos.z + i.velocity.z * p.lookAhead * 0.5,
    );
    if (i.airborne) {
      const t = p.airLandingLook;
      look.y += Math.min(0, i.velocity.y * t - 0.5 * 9.81 * t * t) * 0.5;
    }
    if (!this.initialized) this.target.copy(look);
    else this.target.lerp(look, alpha(dt, p.targetTau));

    // Desired offset from heading + orbit; height from the profile + orbit pitch.
    const yaw = this.heading + this.orbitYaw;
    const basePitch = Math.atan2(p.height - p.lookHeight, p.distance);
    const pitch = Math.max(-0.3, Math.min(1.35, basePitch + this.orbitPitch));
    const dir = this.dir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    const len = Math.hypot(p.distance, p.height - p.lookHeight);

    // Collision: sphere cast from the rider (always free space) toward the desired spot.
    const o = i.riderPos;
    const from = { x: o.x, y: o.y + 0.25, z: o.z };
    const hit = this.world.castShape(from, { x: 0, y: 0, z: 0, w: 1 }, { x: dir.x, y: dir.y, z: dir.z }, this.ball, 0, len, false, undefined, this.groups);
    const allowed = hit ? Math.max(cc.minDistance, hit.time_of_impact - 0.05) : len;
    if (!this.initialized) this.distance = allowed;
    else this.distance += (allowed - this.distance) * alpha(dt, allowed < this.distance ? cc.pullInTau : cc.easeOutTau);
    const goal = this.t1.copy(this.target).addScaledVector(dir, this.distance);
    if (!this.initialized) this.pos.copy(goal);
    else this.pos.lerp(goal, alpha(dt, p.positionTau));
    // Never let smoothing lag carry the camera through geometry: a final, unsmoothed sphere
    // cast from the rider to the smoothed position clamps it to free space immediately.
    const off = this.t2.set(this.pos.x - from.x, this.pos.y - from.y, this.pos.z - from.z);
    const offLen = off.length();
    if (offLen > 1e-4) {
      off.multiplyScalar(1 / offLen);
      const block = this.world.castShape(from, { x: 0, y: 0, z: 0, w: 1 }, { x: off.x, y: off.y, z: off.z }, this.ball, 0, offLen, false, undefined, this.groups);
      if (block) this.pos.set(from.x, from.y, from.z).addScaledVector(off, Math.max(0.3, block.time_of_impact - 0.05));
    }
    this.initialized = true;

    const speedFov = this.opts.reducedMotion ? 0 : Math.min(cc.speedFovMax, Math.max(0, i.velocity.length() - cc.speedFovStart) * cc.speedFovGain);
    const fov = this.opts.fov + speedFov;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov += (fov - this.camera.fov) * alpha(dt, 0.3);
      this.camera.updateProjectionMatrix();
    }
    // When squeezed close (walls, bowls), aim nearer the rider so it stays in frame.
    const k = Math.max(0, Math.min(1, (this.pos.distanceTo(i.riderPos) - cc.minDistance) / (len * 0.6)));
    const aim = this.t2.copy(i.riderPos).lerp(this.target, 0.15 + 0.85 * k);
    this.camera.position.copy(this.pos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(aim);
  }
}
