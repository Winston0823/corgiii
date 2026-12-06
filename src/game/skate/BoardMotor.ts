import { Quaternion, Vector3 } from 'three';
import { RAPIER, Groups, interaction } from '../physics/PhysicsWorld';
import { physicsConfig, surfaceProfiles, assistPresets, type PhysicsConfig } from '../../config/physics';
import type { LevelCollision } from '../levels/LevelCollision';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import { type ActionFrame, isHeld, wasPressed, wasReleased } from '../input/actions';
import { ContactSampler } from './ContactSampler';
import type { SkateStateName } from './SkateState';

const DEG = Math.PI / 180;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smoothAlpha = (dt: number, tau: number) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau));

export type AssistPreset = keyof typeof assistPresets;

/**
 * Hybrid physics-driven board motor (spec §5.1): one Rapier dynamic body (rotation
 * locked, ball collider for walls) carries board + rider mass. Board orientation is
 * explicit (quaternion) and driven by contact sampling. Support comes from per-probe
 * spring/dampers; rolling, grip, push and pump are bounded impulses. Rapier owns
 * gravity and integration; we never overwrite the resulting velocity.
 */
export class BoardMotor {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly sampler: ContactSampler;
  readonly cfg: PhysicsConfig;
  assist: AssistPreset = 'flow';

  /** Board orientation: local +Z forward, +Y up, +X left. */
  readonly q = new Quaternion();
  readonly up = new Vector3(0, 1, 0);
  readonly fwd = new Vector3(0, 0, 1);
  readonly left = new Vector3(1, 0, 0);

  state: SkateStateName = 'Spawn';
  readonly com = new Vector3();
  readonly vel = new Vector3();
  /** Displacement velocity over the last step (what telemetry/energy report). */
  readonly velKin = new Vector3();
  readonly supportNormal = new Vector3(0, 1, 0);
  contactCount = 0;
  load = 0;
  slip = 0;
  slipping = false;
  steer = 0;
  crouching = false;
  crouchTime = 0;
  curvature = 0;
  airTime = 0;
  surface = 'concrete';

  /** Energy bookkeeping (J): kinetic-energy change caused by each impulse category,
   * so any drift not explained by these shows up in tests (spec §5.4 logging). */
  readonly work = { push: 0, pump: 0, roll: 0, brake: 0, drag: 0, grip: 0, suspension: 0 };
  get pumpWork(): number {
    return this.work.pump;
  }
  get pushWork(): number {
    return this.work.push;
  }
  lastPump = { work: 0, timing: 0, curvature: 0, contact: 0 };

  private readonly k: number; // total spring stiffness
  private readonly c: number; // total damping
  private readonly restLength: number;
  private readonly contactTolerance = 0.04;
  private readonly minSupportDot: number;
  private readonly queryGroups = interaction(Groups.PLAYER, Groups.WORLD);
  private readonly compatDot: number;
  private ungroundedTicks = 0;
  private pushRemaining = 0;
  private pushRate = 0;
  private pushDir = 1;
  private sincePush = Infinity;
  private pushBuffered = -1;
  private pumpCooldown = 0;
  private prevNormalValid = false;
  private readonly prevNormal = new Vector3();
  private tick = 0;
  /** COM at the previous tick: kinematic velocity for suspension damping (Rapier's
   * post-step linvel carries a small gravity bias of ~-0.06 m/s at rest). */
  private readonly prevCom = new Vector3();
  private hasPrevCom = false;

  // scratch
  private readonly J = new Vector3();
  private readonly vEst = new Vector3();
  private readonly fT = new Vector3();
  private readonly lT = new Vector3();
  private readonly t1 = new Vector3();
  private readonly t2 = new Vector3();
  private readonly t3 = new Vector3();
  private readonly qt = new Quaternion();

  constructor(
    private readonly world: RAPIER.World,
    level: LevelCollision,
    private readonly events: EventBus<GameEvents>,
    cfg: PhysicsConfig = physicsConfig,
  ) {
    this.cfg = cfg;
    const m = cfg.mass;
    const w = 2 * Math.PI * cfg.suspensionHz;
    this.k = m * w * w;
    this.c = 2 * cfg.suspensionDampingRatio * Math.sqrt(this.k * m);
    this.restLength = cfg.rideHeight + (m * cfg.gravity) / this.k; // static sag puts COM at rideHeight
    this.minSupportDot = Math.cos(cfg.maxSupportAngleDeg * DEG);
    this.compatDot = Math.cos(cfg.compatibleNormalDeg * DEG);

    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().lockRotations().setCcdEnabled(true).setCanSleep(false).setLinearDamping(0).setAngularDamping(0),
    );
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.ball(cfg.bodyRadius)
        .setMass(m)
        .setFriction(0)
        .setRestitution(0)
        .setCollisionGroups(interaction(Groups.PLAYER, Groups.WORLD)),
      this.body,
    );
    this.sampler = new ContactSampler(world, level, cfg.wheelbase / 2, cfg.trackWidth / 2);
  }

  get mass(): number {
    return this.cfg.mass;
  }
  get speed(): number {
    return this.vel.length();
  }
  get grounded(): boolean {
    return this.state === 'Grounded' || this.state === 'Crouched';
  }
  get springRestLength(): number {
    return this.restLength;
  }

  /** Place the board (spawn / reset / test fixtures). Clears transient state (spec §5.6). */
  place(surfacePoint: Vector3, up: Vector3, forward: Vector3, velocity?: Vector3): void {
    const u = this.t1.copy(up).normalize();
    const f = this.t2.copy(forward).addScaledVector(u, -forward.dot(u)).normalize();
    const l = this.t3.crossVectors(u, f);
    this.basisToQuat(l, u, f, this.q);
    this.updateAxes();
    const p = this.t1.copy(surfacePoint).addScaledVector(this.up, this.cfg.rideHeight);
    this.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
    const v = velocity ?? new Vector3();
    this.body.setLinvel({ x: v.x, y: v.y, z: v.z }, true);
    this.body.resetForces(true);
    this.com.copy(p);
    this.vel.copy(v);
    this.velKin.copy(v);
    this.hasPrevCom = false;
    this.state = 'Spawn';
    this.pushRemaining = 0;
    this.pushBuffered = -1;
    this.sincePush = Infinity;
    this.crouching = false;
    this.crouchTime = 0;
    this.pumpCooldown = 0;
    this.curvature = 0;
    this.prevNormalValid = false;
    this.ungroundedTicks = 0;
    this.airTime = 0;
    this.steer = 0;
  }

  /** State-specific forces before the physics step (spec §5.8 tick order). */
  preStep(frame: ActionFrame, dt: number, tick: number): void {
    this.tick = tick;
    const cfg = this.cfg;
    const t = this.body.translation();
    const v = this.body.linvel();
    this.com.set(t.x, t.y, t.z);
    this.vel.set(v.x, v.y, v.z);
    this.updateAxes();

    // 1. Query support geometry.
    const maxLen = this.restLength + cfg.probeReach;
    const nearCount = this.sampler.sample(this.com, this.up, this.fwd, this.left, maxLen, this.minSupportDot, this.body);
    const contacts = this.computeSupport(nearCount);

    // 2. State transition.
    this.updateState(contacts > 0, dt);

    // 3. Orientation and steering.
    this.steer += (frame.steer - this.steer) * smoothAlpha(dt, cfg.steerResponse);
    if (this.grounded) this.alignToSupport(dt);
    else this.airAlign(nearCount, dt);

    // 4. Forces / impulses.
    this.J.set(0, 0, 0);
    this.vEst.copy(this.vel);
    this.handleCrouchAndPump(frame, dt);
    if (this.grounded) this.groundForces(frame, dt);
    else this.airForces(dt);
    this.aeroDrag(dt);
    if (this.J.lengthSq() > 0) this.body.applyImpulse({ x: this.J.x, y: this.J.y, z: this.J.z }, true);
    this.prevCom.copy(this.com);
    this.hasPrevCom = true;
  }

  /** After the physics step: refresh cached kinematics for snapshots. */
  postStep(dt: number): void {
    const t = this.body.translation();
    const v = this.body.linvel();
    this.velKin.set(t.x - this.com.x, t.y - this.com.y, t.z - this.com.z).multiplyScalar(1 / dt);
    this.com.set(t.x, t.y, t.z);
    this.vel.set(v.x, v.y, v.z);
  }

  // ------------------------------------------------------------------ support
  private computeSupport(nearCount: number): number {
    const probes = this.sampler.probes;
    let contacts = 0;
    if (nearCount === 0) {
      this.contactCount = 0;
      return 0;
    }
    // Reference = closest supporting probe; average only normals compatible with it,
    // so we never blend across a sharp edge (spec §5.2).
    let ref = -1;
    let best = Infinity;
    for (let i = 0; i < 4; i++) {
      const p = probes[i];
      if (p.support && p.distance < best) {
        best = p.distance;
        ref = i;
      }
    }
    const n = this.t1.set(0, 0, 0);
    const refN = probes[ref].normal;
    let surface = probes[ref].surface;
    for (const p of probes) {
      if (!p.support || p.normal.dot(refN) < this.compatDot) {
        p.support = false;
        continue;
      }
      n.add(p.normal);
      if (p.distance < this.restLength + this.contactTolerance) contacts++;
    }
    this.supportNormal.copy(n.normalize());
    this.surface = surface;
    this.contactCount = contacts;
    return contacts;
  }

  private updateState(inContact: boolean, dt: number): void {
    const prev = this.state;
    if (inContact) {
      this.ungroundedTicks = 0;
      if (prev === 'Airborne' || prev === 'Spawn') {
        if (prev === 'Airborne') {
          const impact = Math.max(0, -this.vel.dot(this.supportNormal));
          this.events.emit('Land', { tick: this.tick, impactSpeed: impact, airTime: this.airTime });
        }
        this.setState(this.crouching ? 'Crouched' : 'Grounded');
      }
      this.airTime = 0;
    } else {
      this.ungroundedTicks++;
      if (prev === 'Spawn') this.setState('Airborne');
      // Two-tick hysteresis avoids flicker on seams; ground forces already need real contact.
      if ((prev === 'Grounded' || prev === 'Crouched') && this.ungroundedTicks >= 2) {
        this.setState('Airborne');
        this.events.emit('Takeoff', { tick: this.tick, speed: this.vel.length(), reason: 'contactLoss' });
        this.prevNormalValid = false;
        this.curvature = 0;
      }
      if (this.state === 'Airborne') this.airTime += dt;
    }
  }

  private setState(s: SkateStateName): void {
    if (s === this.state) return;
    const from = this.state;
    this.state = s;
    this.events.emit('StateChange', { tick: this.tick, from, to: s });
  }

  // ------------------------------------------------------------------ orientation
  private alignToSupport(dt: number): void {
    const cfg = this.cfg;
    const probes = this.sampler.probes;
    const n = this.supportNormal;
    // Pitch from front/rear contact difference (chord), so transitions are followed smoothly.
    const front = this.t2.set(0, 0, 0);
    const rear = this.t3.set(0, 0, 0);
    let nf = 0, nr = 0;
    for (const p of probes) {
      if (!p.support) continue;
      if (p.localZ > 0) { front.add(p.point); nf++; } else { rear.add(p.point); nr++; }
    }
    const target = this.t1.copy(n);
    if (nf > 0 && nr > 0) {
      front.multiplyScalar(1 / nf);
      rear.multiplyScalar(1 / nr);
      const chord = front.sub(rear).normalize();
      const cand = this.t3.copy(n).addScaledVector(chord, -n.dot(chord)).normalize();
      if (cand.dot(n) > 0.7) target.copy(cand);
    }
    this.rotateUpToward(target, cfg.alignRate * dt);
    this.applyYaw(dt);
    this.updateAxes();

    // Curvature of the path (1/m, + = concave) from the change of support normal.
    const vt = this.t2.copy(this.vel).addScaledVector(n, -this.vel.dot(n));
    const ds = vt.length() * dt;
    let k = 0;
    if (this.prevNormalValid && ds > 1e-4) {
      const ang = Math.acos(clamp(this.prevNormal.dot(n), -1, 1));
      const dn = this.t3.copy(n).sub(this.prevNormal);
      const sign = dn.dot(vt) < 0 ? 1 : -1;
      k = (sign * ang) / ds;
    }
    this.curvature += (k - this.curvature) * smoothAlpha(dt, cfg.curvatureFilterTau);
    this.prevNormal.copy(n);
    this.prevNormalValid = true;
  }

  private airAlign(nearCount: number, dt: number): void {
    // Landing assist: bounded re-orientation toward a nearby surface while descending onto it.
    const cfg = this.cfg;
    let target: Vector3 | null = null;
    if (nearCount > 0 && this.vel.dot(this.supportNormal) < 0) target = this.supportNormal;
    else {
      const p = this.sampler.sampleWorldDown(this.com, this.restLength + cfg.landingAssistDistance, this.body);
      if (p.support && this.vel.dot(p.normal) < 0) target = p.normal;
    }
    const scale = assistPresets[this.assist].landingAssist;
    if (target) this.rotateUpToward(target, cfg.airAlignRate * scale * dt);
    this.updateAxes();
  }

  private rotateUpToward(target: Vector3, maxAngle: number): void {
    const dot = clamp(this.up.dot(target), -1, 1);
    const ang = Math.acos(dot);
    if (ang < 1e-6) return;
    const axis = this.t3.crossVectors(this.up, target);
    if (axis.lengthSq() < 1e-12) return;
    axis.normalize();
    this.qt.setFromAxisAngle(axis, Math.min(ang, maxAngle));
    this.q.premultiply(this.qt).normalize();
    this.updateAxes();
  }

  private applyYaw(dt: number): void {
    const cfg = this.cfg;
    const n = this.supportNormal;
    const vf = this.vel.dot(this.fwd);
    const speed = Math.abs(vf);
    const steerAngle = this.steer * (cfg.maxSteerAngleDeg + (cfg.highSpeedSteerAngleDeg - cfg.maxSteerAngleDeg) * clamp(speed / cfg.steerSpeedFalloff, 0, 1)) * DEG;
    // Positive yaw about up turns left (+X); right steer (+1) turns right.
    let carve = (-vf * Math.tan(steerAngle)) / cfg.wheelbase;
    // Keep requested curvature inside available grip (spec: a_lat = v^2/R); excess becomes slip.
    const gripLimit = (cfg.lateralGrip * cfg.gravity * Math.max(this.load / (cfg.mass * cfg.gravity), 0.3) * 0.95) / Math.max(speed, 0.1);
    carve = clamp(carve, -Math.min(gripLimit, cfg.maxYawRate), Math.min(gripLimit, cfg.maxYawRate));
    const w = clamp(1 - speed / cfg.kickturnSpeed, 0, 1);
    const kick = -this.steer * cfg.kickturnYawRate;
    const yaw = w * kick + (1 - w) * carve;
    if (yaw === 0) return;
    this.qt.setFromAxisAngle(n, yaw * dt);
    this.q.premultiply(this.qt).normalize();
  }

  // ------------------------------------------------------------------ forces
  private groundForces(frame: ActionFrame, dt: number): void {
    const cfg = this.cfg;
    const m = cfg.mass;
    const n = this.supportNormal;
    const probes = this.sampler.probes;
    const surf = surfaceProfiles[this.surface] ?? surfaceProfiles.concrete;

    // Suspension: one spring/damper along the gradient of the distance field (closest
    // surface point -> COM). A force along grad(d) derives from a potential U(d), so the
    // support is conservative (only the damper removes energy) even while the board
    // re-orients kinematically. Probes still decide contact validity and board pitch.
    // Falls back to the probe normal near walls/edges where the closest point is not floor.
    let dist = Infinity;
    const nS = this.t2;
    const proj = this.world.projectPoint(this.com, true, undefined, this.queryGroups, undefined, this.body);
    if (proj) {
      nS.set(this.com.x - proj.point.x, this.com.y - proj.point.y, this.com.z - proj.point.z);
      dist = nS.length();
      if (dist > 1e-4) nS.multiplyScalar(1 / dist);
      if (dist <= 1e-4 || proj.isInside || nS.dot(n) < this.compatDot) dist = Infinity;
    }
    if (dist === Infinity) {
      nS.copy(n);
      let sum = 0, cnt = 0;
      for (const p of probes) if (p.support) { sum += p.distance * Math.max(0.2, p.dir.dot(n) * -1); cnt++; }
      dist = cnt ? sum / cnt : Infinity;
    }
    const vn = this.hasPrevCom ? this.t3.copy(this.com).sub(this.prevCom).dot(nS) / dt : this.vEst.dot(nS);
    const fMax = cfg.maxSuspensionForceG * m * cfg.gravity;
    const load = dist < this.restLength ? clamp(this.k * (this.restLength - dist) - this.c * vn, 0, fMax) : 0;
    this.load = load;
    this.addImpulse(nS, load * dt, 'suspension');
    const loadFactor = load / (m * cfg.gravity);

    // Tangent frame on the support plane.
    const fT = this.fT.copy(this.fwd).addScaledVector(n, -this.fwd.dot(n));
    if (fT.lengthSq() < 1e-8) fT.copy(this.fwd);
    fT.normalize();
    const lT = this.lT.crossVectors(n, fT);

    // Rolling resistance: weak, load-proportional, never reverses direction.
    let vf = this.vEst.dot(fT);
    const roll = cfg.rollingDecel * surf.roll * clamp(loadFactor, 0, 3);
    this.addImpulse(fT, -Math.sign(vf) * Math.min(Math.abs(vf), roll * dt) * m, 'roll');

    // Brake (deliberate energy loss).
    vf = this.vEst.dot(fT);
    if (isHeld(frame, 'brake') && !isHeld(frame, 'manual')) {
      const b = cfg.brakeDecel * clamp(loadFactor, 0.3, 1.5);
      this.addImpulse(fT, -Math.sign(vf) * Math.min(Math.abs(vf), b * dt) * m, 'brake');
    }

    // Push: finite-duration efforts at a rate-limited cadence, fading near target speed.
    this.updatePush(frame, dt, fT);

    // Lateral grip opposing slip, capped by normal load and surface friction.
    const vl = this.vEst.dot(lT);
    const need = -m * vl;
    const cap = cfg.lateralGrip * surf.grip * load * dt;
    const jl = clamp(need, -cap, cap);
    this.addImpulse(lT, jl, 'grip');
    this.slip = Math.abs(vl - jl / m);
    this.slipping = this.slip > cfg.slipVisualThreshold;
  }

  private updatePush(frame: ActionFrame, dt: number, fT: Vector3): void {
    const cfg = this.cfg;
    this.sincePush += dt;
    const blocked = this.crouching || isHeld(frame, 'manual');
    if (wasPressed(frame, 'push')) this.pushBuffered = cfg.pushBufferTime;
    else if (this.pushBuffered > 0) this.pushBuffered -= dt;
    const wants = this.pushBuffered > 0 || isHeld(frame, 'push');
    if (wants && !blocked && this.pushRemaining <= 0 && this.sincePush >= cfg.pushInterval) {
      const vf = this.vEst.dot(fT);
      const speed = Math.abs(vf);
      const dv = cfg.pushSpeedIncrement * clamp((cfg.pushTargetSpeed - speed) / cfg.pushSpeedIncrement, 0, 1);
      this.pushBuffered = -1;
      if (dv > 0.01) {
        this.pushDir = speed > 0.3 ? Math.sign(vf) : 1;
        this.pushRemaining = cfg.pushDuration;
        this.pushRate = dv / cfg.pushDuration;
        this.sincePush = 0;
        this.events.emit('Push', { tick: this.tick, speed, deltaV: dv });
      }
    }
    if (this.pushRemaining > 0) {
      const h = Math.min(dt, this.pushRemaining);
      this.pushRemaining -= dt;
      this.addImpulse(fT, this.pushDir * this.pushRate * h * this.cfg.mass, 'push');
    }
  }

  private handleCrouchAndPump(frame: ActionFrame, dt: number): void {
    this.pumpCooldown = Math.max(0, this.pumpCooldown - dt);
    const held = isHeld(frame, 'pump');
    if (held && !this.crouching) {
      this.crouching = true;
      this.crouchTime = 0;
    } else if (held) this.crouchTime += dt;

    if (wasReleased(frame, 'pump') && this.crouching) {
      this.crouching = false;
      this.tryPump(this.crouchTime);
    } else if (!held) this.crouching = false;

    if (this.grounded) this.setState(this.crouching ? 'Crouched' : 'Grounded');
  }

  /** Bounded positive work from a crouch->extend in a concave transition (spec §5.4). */
  private tryPump(crouchTime: number): void {
    const cfg = this.cfg;
    if (!this.grounded || this.pumpCooldown > 0) return;
    const n = this.supportNormal;
    const vt = this.t2.copy(this.vEst).addScaledVector(n, -this.vEst.dot(n));
    const s = vt.length();
    if (s < 0.3) return;
    const scale = assistPresets[this.assist].pumpTimingWindowScale;
    const [i0, i1] = cfg.pumpCrouchIdeal;
    const hi = Math.min(cfg.pumpCrouchMax, i1 * scale);
    let timing = 0;
    if (crouchTime >= i0 && crouchTime <= hi) timing = 1;
    else if (crouchTime >= cfg.pumpCrouchMin && crouchTime < i0) timing = (crouchTime - cfg.pumpCrouchMin) / (i0 - cfg.pumpCrouchMin);
    else if (crouchTime > hi && crouchTime < cfg.pumpCrouchMax) timing = 1 - (crouchTime - hi) / (cfg.pumpCrouchMax - hi);
    const curvature = clamp((this.curvature - cfg.pumpCurvatureDeadzone) / (cfg.pumpCurvatureRef - cfg.pumpCurvatureDeadzone), 0, 1);
    const contact = clamp(this.load / (cfg.mass * cfg.gravity), 0, 1) * (this.contactCount / 4);
    const work = cfg.maxPumpWork * timing * curvature * contact;
    this.lastPump = { work, timing, curvature, contact };
    this.pumpCooldown = cfg.pumpCooldown;
    if (work <= 0) return;
    const s2 = Math.sqrt(s * s + (2 * work) / cfg.mass);
    this.addImpulse(vt.normalize(), cfg.mass * (s2 - s), 'pump');
    this.events.emit('Pump', { tick: this.tick, work, timing, curvature, contact, speedBefore: s, speedAfter: s2 });
  }

  private airForces(_dt: number): void {
    this.load = 0;
    this.slip = 0;
    this.slipping = false;
  }

  private aeroDrag(dt: number): void {
    const cfg = this.cfg;
    const v = this.vEst.length();
    if (v < 1e-4) return;
    let a = cfg.dragCoeff * v * v;
    if (v > cfg.softSpeedCap) a += cfg.softCapStrength * (v - cfg.softSpeedCap) ** 2; // smooth limiter
    const dv = Math.min(v, a * dt);
    this.addImpulse(this.t3.copy(this.vEst).multiplyScalar(-1 / v), dv * cfg.mass, 'drag');
  }

  private addImpulse(dir: Vector3, magnitude: number, kind: keyof BoardMotor['work']): void {
    if (magnitude === 0) return;
    const before = this.vEst.lengthSq();
    this.J.addScaledVector(dir, magnitude);
    this.vEst.addScaledVector(dir, magnitude / this.cfg.mass);
    this.work[kind] += 0.5 * this.cfg.mass * (this.vEst.lengthSq() - before);
  }

  // ------------------------------------------------------------------ helpers
  private updateAxes(): void {
    this.up.set(0, 1, 0).applyQuaternion(this.q);
    this.fwd.set(0, 0, 1).applyQuaternion(this.q);
    this.left.set(1, 0, 0).applyQuaternion(this.q);
  }

  private basisToQuat(x: Vector3, y: Vector3, z: Vector3, out: Quaternion): void {
    // Rotation matrix with columns x, y, z -> quaternion.
    const m00 = x.x, m01 = y.x, m02 = z.x;
    const m10 = x.y, m11 = y.y, m12 = z.y;
    const m20 = x.z, m21 = y.z, m22 = z.z;
    const tr = m00 + m11 + m22;
    if (tr > 0) {
      const s = 0.5 / Math.sqrt(tr + 1);
      out.set((m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s);
    } else if (m00 > m11 && m00 > m22) {
      const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
      out.set(0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s);
    } else if (m11 > m22) {
      const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
      out.set((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s);
    } else {
      const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
      out.set((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s);
    }
    out.normalize();
  }

  dispose(): void {
    this.world.removeRigidBody(this.body);
  }
}
