import { Quaternion, Vector3 } from 'three';
import { RAPIER, Groups, interaction } from '../physics/PhysicsWorld';
import { physicsConfig, surfaceProfiles, assistPresets, type PhysicsConfig } from '../../config/physics';
import type { LevelCollision } from '../levels/LevelCollision';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import { type ActionFrame, isHeld, wasPressed, wasReleased } from '../input/actions';
import { ContactSampler } from './ContactSampler';
import type { SkateStateName } from './SkateState';
import { AirTricks } from './AirTricks';
import { evaluateLanding, type LandingQuality } from './Landing';
import { RailSystem, type Rail, type GrindCandidate } from './Rails';
import { DEG2RAD } from './rotation';

const DEG = DEG2RAD;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smoothAlpha = (dt: number, tau: number) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau));
const Y = new Vector3(0, 1, 0);

export type AssistPreset = keyof typeof assistPresets;

interface GrindState {
  rail: Rail;
  s: number;
  /** Signed speed along increasing s. */
  v: number;
  type: '5050' | 'boardslide';
  /** +1/-1: board forward relative to the rail tangent (50-50) or side (boardslide). */
  facing: 1 | -1;
  blend: number;
  readonly from: Vector3;
  time: number;
}

interface SafePose {
  point: Vector3;
  fwd: Vector3;
}

/**
 * Hybrid physics-driven board motor (spec §5.1, §5.5-5.8). One Rapier dynamic body
 * (rotation locked, ball collider for walls) carries board + rider mass. Board orientation
 * is explicit (quaternion). Single physics authority per state:
 *  - Grounded/Crouched/Manual/Bail/Recovery: conservative support spring + bounded impulses;
 *  - Airborne: gravity (Rapier) + bounded air control; rotation is bookkeeping only;
 *  - Grinding: body switched to kinematic and moved along the rail by arc length; the
 *    dynamic body is restored with the rail tangent velocity on exit.
 * Rapier owns gravity and integration; we never overwrite a resulting velocity.
 */
export class BoardMotor {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly sampler: ContactSampler;
  readonly rails: RailSystem;
  readonly tricks = new AirTricks();
  readonly cfg: PhysicsConfig;
  assist: AssistPreset = 'flow';

  /** Rider/board orientation: local +Z forward, +Y up, +X left. */
  readonly q = new Quaternion();
  readonly up = new Vector3(0, 1, 0);
  readonly fwd = new Vector3(0, 0, 1);
  readonly left = new Vector3(1, 0, 0);
  /** Deck orientation relative to the rider (flip roll, shove-it yaw, manual pitch). */
  readonly deckOffset = new Quaternion();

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
  /** Ollie crouch charge time (s) while the ollie action is held. */
  ollieCharge = 0;
  curvature = 0;
  airTime = 0;
  surface = 'concrete';
  /** Manual balance (-1..1 = limits); sign: + nose heavy. */
  manualBalance = 0;
  manualType: 'nose' | 'tail' = 'tail';
  wobble = 0;
  lastLanding: { quality: LandingQuality; reasons: string[] } = { quality: 'clean', reasons: [] };
  grind: GrindState | null = null;
  /** Tricks performed in the current line that bank only on a stable landing. */
  pending: Array<{ name: string; spinDeg: number; flips: number; airTime: number; grindTime?: number }> = [];

  /** Energy bookkeeping (J): kinetic-energy change caused by each impulse category,
   * so any drift not explained by these shows up in tests (spec §5.4 logging). */
  readonly work = { push: 0, pump: 0, roll: 0, brake: 0, drag: 0, grip: 0, suspension: 0, pop: 0, air: 0, bail: 0 };
  get pumpWork(): number {
    return this.work.pump;
  }
  get pushWork(): number {
    return this.work.push;
  }
  lastPump = { work: 0, timing: 0, curvature: 0, contact: 0 };

  private readonly k: number;
  private readonly c: number;
  private readonly restLength: number;
  private readonly contactTolerance = 0.04;
  private readonly minSupportDot: number;
  private readonly queryGroups = interaction(Groups.PLAYER, Groups.WORLD);
  private readonly compatDot: number;
  private readonly notRail: (c: RAPIER.Collider) => boolean;
  private ungroundedTicks = 0;
  /** After a drop-in the wheels ride the steep wall lightly: brief contact loss is not an air. */
  private dropInGrace = 0;
  /** Active drop-in arc over a lip (kinematic pivot about the coping). */
  private dropIn: { pivot: Vector3; from: Vector3; axis: Vector3; angle: number; R: number; q0: Quaternion; q1: Quaternion; t: number; T: number; v0: number; h0: number } | null = null;
  private pushRemaining = 0;
  private pushRate = 0;
  private pushDir = 1;
  private sincePush = Infinity;
  private pushBuffered = -1;
  private pumpCooldown = 0;
  private prevNormalValid = false;
  private readonly prevNormal = new Vector3();
  private readonly lastSupportNormal = new Vector3(0, 1, 0);
  private tick = 0;
  private readonly prevCom = new Vector3();
  private hasPrevCom = false;
  private popLockout = 0;
  private sinceGrounded = Infinity;
  private poppedThisSupport = false;
  private jumpBuffer = -1;
  private bufferedCharge = 0;
  private bailTimer = 0;
  private recoveryTimer = 0;
  private manualVel = 0;
  private railCooldown = new Map<string, number>();
  private safePoses: SafePose[] = [];
  private safeTimer = 0;
  private stableTime = 0;

  // scratch
  private readonly J = new Vector3();
  private readonly vEst = new Vector3();
  private readonly fT = new Vector3();
  private readonly lT = new Vector3();
  private readonly t1 = new Vector3();
  private readonly t2 = new Vector3();
  private readonly t3 = new Vector3();
  private readonly t4 = new Vector3();
  private readonly qt = new Quaternion();
  private readonly qd = new Quaternion();
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  constructor(
    private readonly world: RAPIER.World,
    private readonly level: LevelCollision,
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
    this.notRail = (c) => !level.isRail(c.handle);

    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().lockRotations().setCcdEnabled(true).setCanSleep(false).setLinearDamping(0).setAngularDamping(0),
    );
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.ball(cfg.bodyRadius).setMass(m).setFriction(0).setRestitution(0).setCollisionGroups(interaction(Groups.PLAYER, Groups.WORLD)),
      this.body,
    );
    this.sampler = new ContactSampler(world, level, cfg.wheelbase / 2, cfg.trackWidth / 2);
    this.rails = new RailSystem(level.data.rails ?? []);
  }

  get mass(): number {
    return this.cfg.mass;
  }
  get speed(): number {
    return this.vel.length();
  }
  get grounded(): boolean {
    return this.state === 'Grounded' || this.state === 'Crouched' || this.state === 'Manual' || this.state === 'Recovery';
  }
  get springRestLength(): number {
    return this.restLength;
  }
  private get preset() {
    return assistPresets[this.assist];
  }

  /** Place the board (spawn / reset / recovery / fixtures). Clears transient state (spec §5.6). */
  place(surfacePoint: Vector3, up: Vector3, forward: Vector3, velocity?: Vector3): void {
    if (this.body.bodyType() !== RAPIER.RigidBodyType.Dynamic) this.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    const u = this.t1.copy(up).normalize();
    const f = this.t2.copy(forward).addScaledVector(u, -forward.dot(u)).normalize();
    const l = this.t3.crossVectors(u, f);
    basisToQuat(l, u, f, this.q);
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
    this.ollieCharge = 0;
    this.pumpCooldown = 0;
    this.curvature = 0;
    this.prevNormalValid = false;
    this.ungroundedTicks = 0;
    this.airTime = 0;
    this.steer = 0;
    this.popLockout = 0;
    this.sinceGrounded = Infinity;
    this.poppedThisSupport = false;
    this.jumpBuffer = -1;
    this.bailTimer = 0;
    this.recoveryTimer = 0;
    this.manualBalance = 0;
    this.manualVel = 0;
    this.wobble = 0;
    this.grind = null;
    this.dropIn = null;
    this.dropInGrace = 0;
    this.railCooldown.clear();
    this.pending = [];
    this.tricks.reset();
    this.deckOffset.identity();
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
    this.popLockout = Math.max(0, this.popLockout - dt);
    this.dropInGrace = Math.max(0, this.dropInGrace - dt);
    this.wobble = Math.max(0, this.wobble - dt);
    for (const [id, c] of this.railCooldown) {
      if (c - dt <= 0) this.railCooldown.delete(id);
      else this.railCooldown.set(id, c - dt);
    }
    this.J.set(0, 0, 0);
    this.vEst.copy(this.vel);

    if (this.state === 'Grinding') {
      this.grindStep(frame, dt);
      this.finishStep();
      return;
    }
    if (this.dropIn) {
      this.dropInStep(dt);
      this.finishStep();
      return;
    }

    // 1. Query support geometry.
    const maxLen = this.restLength + cfg.probeReach;
    const nearCount = this.sampler.sample(this.com, this.up, this.fwd, this.left, maxLen, this.minSupportDot, this.body);
    const contacts = this.popLockout > 0 ? 0 : this.computeSupport(nearCount);

    // 2. State transition (landing judgement happens here).
    this.updateState(contacts > 0, frame, dt);
    const controllable = this.state !== 'Bail' && this.state !== 'Recovery';

    // 3. Orientation and steering.
    this.steer += ((controllable ? frame.steer : 0) - this.steer) * smoothAlpha(dt, cfg.steerResponse);
    if (this.grounded || this.state === 'Bail') {
      if (contacts > 0) this.alignToSupport(dt, this.state !== 'Bail' && !this.flipModifier(frame));
    } else this.airControl(frame, nearCount, dt);

    // 4. Inputs that change state, then forces.
    if (controllable) {
      this.handleCrouchPumpOllie(frame, dt);
      this.handleManual(frame, dt);
      if (this.state === 'Airborne' && this.tryCaptureRail(frame)) {
        this.finishStep();
        return;
      }
    }
    if (this.state === 'Bail') this.bailStep(dt);
    if (this.state === 'Recovery') {
      this.recoveryTimer -= dt;
      if (this.recoveryTimer <= 0) this.setState('Grounded');
    }
    if (this.grounded || (this.state === 'Bail' && contacts > 0)) this.groundForces(frame, dt);
    else {
      this.airForces();
      this.airSteer(frame, dt);
    }
    this.aeroDrag(dt);
    this.updateDeckOffset();
    this.updateSafePose(dt);
    this.finishStep();
  }

  private finishStep(): void {
    if (this.J.lengthSq() > 0 && this.body.bodyType() === RAPIER.RigidBodyType.Dynamic) this.body.applyImpulse({ x: this.J.x, y: this.J.y, z: this.J.z }, true);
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
    for (const p of probes) {
      if (!p.support || p.normal.dot(refN) < this.compatDot) {
        p.support = false;
        continue;
      }
      n.add(p.normal);
      if (p.distance < this.restLength + this.contactTolerance) contacts++;
    }
    this.supportNormal.copy(n.normalize());
    this.surface = probes[ref].surface;
    this.contactCount = contacts;
    return contacts;
  }

  private updateState(inContact: boolean, frame: ActionFrame, dt: number): void {
    const prev = this.state;
    if (inContact) {
      this.ungroundedTicks = 0;
      this.sinceGrounded = 0;
      this.lastSupportNormal.copy(this.supportNormal);
      if (prev === 'Airborne' || prev === 'Spawn') {
        if (prev === 'Airborne') this.land(frame);
        else this.setState('Grounded');
        this.poppedThisSupport = false;
      }
      this.airTime = 0;
    } else {
      this.ungroundedTicks++;
      this.sinceGrounded += dt;
      if (prev === 'Spawn') this.setState('Airborne');
      // Two-tick hysteresis avoids flicker on seams; ground forces already need real contact.
      if ((prev === 'Grounded' || prev === 'Crouched' || prev === 'Manual' || prev === 'Recovery') && this.ungroundedTicks >= 2) {
        if ((prev === 'Grounded' || prev === 'Crouched') && (this.dropInGrace > 0 || this.tryDropIn())) return;
        this.takeoff('contactLoss');
      }
      if (this.state === 'Airborne') this.airTime += dt;
    }
  }

  /**
   * Drop-in: the deck ended under a slow rider and a steep transition wall continues below the
   * lip (pool, bowl, ramp). Instead of falling off, the board pivots about the coping onto the
   * wall over a short arc, like leaning in. Faster riders, popped riders and plain box edges
   * (non-transition surfaces) air off as usual.
   */
  /** True while the board pivots over a coping (kinematic arc). */
  get droppingIn(): boolean {
    return this.dropIn !== null;
  }

  private tryDropIn(): boolean {
    const cfg = this.cfg;
    if (this.popLockout > 0) return false;
    if (this.lastSupportNormal.y < Math.cos(cfg.dropInDeckMaxDeg * DEG)) return false;
    const travel = this.t4.set(this.vel.x, 0, this.vel.z);
    const sh = travel.length();
    if (sh < 0.2 || this.vel.length() > cfg.dropInMaxSpeed) return false;
    travel.multiplyScalar(1 / sh);
    // Deck height under the rider; find the wall face just below the lip, looking back.
    const deckY = this.com.y - cfg.rideHeight * this.lastSupportNormal.y;
    const cast = (depth: number) => {
      const o = this.ray.origin, d = this.ray.dir;
      o.x = this.com.x + travel.x * 0.6; o.y = deckY - depth; o.z = this.com.z + travel.z * 0.6;
      d.x = -travel.x; d.y = 0; d.z = -travel.z;
      return this.world.castRayAndGetNormal(this.ray, 1.0, true, undefined, this.queryGroups, undefined, this.body, this.notRail);
    };
    const top = cast(0.03);
    const below = cast(0.3);
    if (!top || !below) return false;
    if (!surfaceProfiles[this.level.surfaceOf(below.collider.handle)]?.transition) return false;
    const n = new Vector3(below.normal.x, below.normal.y, below.normal.z);
    const pt = new Vector3(this.com.x + travel.x * 0.6, deckY - 0.3, this.com.z + travel.z * 0.6).addScaledVector(travel, -below.timeOfImpact);
    this.level.smoothNormal(below.collider.handle, below.normal, pt.x, pt.y, pt.z, n);
    if (n.y > Math.cos(cfg.dropInMinWallDeg * DEG) || n.dot(travel) < 0.5) return false;
    const pivot = new Vector3(this.com.x + travel.x * (0.6 - top.timeOfImpact), deckY, this.com.z + travel.z * (0.6 - top.timeOfImpact));
    const from = this.com.clone().sub(pivot);
    const R = Math.max(0.05, from.length());
    from.multiplyScalar(1 / R);
    const angle = from.angleTo(n);
    const axis = new Vector3().crossVectors(from, n).normalize();
    const down = Y.clone().negate().addScaledVector(n, n.y).normalize();
    const fakie = this.fwd.dot(travel) < 0;
    const f1 = fakie ? down.clone().negate() : down;
    const q1 = new Quaternion();
    basisToQuat(new Vector3().crossVectors(n, f1), n, f1, q1);
    const v0 = Math.max(this.vel.length(), 0.5);
    this.dropIn = { pivot, from, axis, angle, R, q0: this.q.clone(), q1, t: 0, T: Math.max(0.08, (R * angle) / v0), v0, h0: this.com.y };
    this.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    this.ungroundedTicks = 0;
    this.events.emit('DropIn', { tick: this.tick, speed: v0 });
    return true;
  }

  private dropInStep(dt: number): void {
    const d = this.dropIn!;
    d.t += dt;
    const a = Math.min(1, d.t / d.T);
    const dir = this.t1.copy(d.from).applyAxisAngle(d.axis, d.angle * a);
    const target = this.t2.copy(d.pivot).addScaledVector(dir, d.R);
    this.q.copy(d.q0).slerp(d.q1, a);
    this.updateAxes();
    this.supportNormal.copy(dir); // the support rotates over the coping with the board
    // Energy: speed from the height lost so far (no work added).
    const speed = Math.sqrt(Math.max(0, d.v0 * d.v0 + 2 * this.cfg.gravity * (d.h0 - target.y)));
    const tangent = this.t3.crossVectors(d.axis, dir).normalize();
    this.vel.copy(tangent).multiplyScalar(speed);
    this.body.setNextKinematicTranslation({ x: target.x, y: target.y, z: target.z });
    this.load = this.cfg.mass * this.cfg.gravity;
    if (a >= 1) {
      // Hand back to the dynamic motor on the wall, moving down it.
      const down = this.t4.copy(Y).negate().addScaledVector(this.up, this.up.y).normalize();
      this.vel.copy(down).multiplyScalar(speed);
      this.dropIn = null;
      this.lastSupportNormal.copy(this.up);
      this.supportNormal.copy(this.up);
      this.dropInGrace = this.cfg.dropInGrace;
      this.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      this.body.setTranslation({ x: target.x, y: target.y, z: target.z }, true);
      this.body.setLinvel({ x: this.vel.x, y: this.vel.y, z: this.vel.z }, true);
      this.vEst.copy(this.vel);
      this.prevNormalValid = false;
      this.hasPrevCom = false;
    }
  }

  private takeoff(reason: 'contactLoss' | 'pop'): void {
    if (this.state === 'Manual') this.exitManual();
    this.setState('Airborne');
    this.tricks.start(reason === 'pop');
    this.events.emit('Takeoff', { tick: this.tick, speed: this.vel.length(), reason });
    this.prevNormalValid = false;
    this.curvature = 0;
  }

  /** Landing judgement and outcome (spec §5.6). */
  private land(frame: ActionFrame): void {
    const cfg = this.cfg;
    const tr = this.tricks;
    const impact = Math.max(0, -this.vel.dot(this.supportNormal));
    const judged = evaluateLanding(
      {
        boardUp: this.up, boardFwd: this.fwd, normal: this.supportNormal, velocity: this.vel,
        rollResidual: tr.rollResidual, yawResidual: tr.deckYawResidual, impactSpeed: impact, spinRate: tr.spinRate,
      },
      cfg,
      this.preset.landingTiltScale,
    );
    this.lastLanding = judged;
    this.events.emit('Land', { tick: this.tick, impactSpeed: impact, airTime: this.airTime, quality: judged.quality, reasons: judged.reasons });
    if (judged.quality === 'bail') {
      this.bail(judged.reasons.join(', '));
      return;
    }
    const name = tr.trickName();
    if (name) this.pending.push({ name, spinDeg: Math.round((tr.yaw * 180) / Math.PI), flips: tr.completedFlips, airTime: this.airTime });
    this.bank();
    // Clean up the deck offset (caught) and give a bounded heading assist toward travel.
    tr.reset();
    this.deckOffset.identity();
    this.yawAssistTowardTravel(cfg.landingYawAssistDeg * DEG * this.preset.landingAssist);
    if (judged.quality === 'wobble') this.wobble = cfg.wobbleTime;
    this.stableTime = 0;
    if (isHeld(frame, 'manual') && (isHeld(frame, 'push') || isHeld(frame, 'brake'))) this.enterManual(isHeld(frame, 'push') ? 'nose' : 'tail');
    else this.setState(this.crouching ? 'Crouched' : 'Grounded');
    if (this.jumpBuffer > 0) {
      this.jumpBuffer = -1;
      this.pop(this.bufferedCharge);
    }
  }

  private bank(): void {
    for (const p of this.pending) this.events.emit('TrickDetected', { tick: this.tick, ...p });
    this.pending = [];
  }

  private bail(reason: string): void {
    if (this.grind) this.exitGrind('obstruction', false);
    if (this.state === 'Manual') this.exitManual();
    this.pending = [];
    this.tricks.reset();
    this.setState('Bail');
    this.bailTimer = this.cfg.recoveryDelay;
    this.crouching = false;
    this.events.emit('Bail', { tick: this.tick, reason });
  }

  private bailStep(dt: number): void {
    this.bailTimer -= dt;
    if (this.bailTimer > 0) return;
    // Recover in place if this spot is safe and nearly stopped, else at the last safe pose.
    const here = this.contactCount > 0 && this.supportNormal.y > 0.9 && this.vel.length() < 1.5;
    if (here) {
      const point = this.t1.copy(this.com).addScaledVector(this.supportNormal, -this.cfg.rideHeight);
      const f = this.t2.set(this.fwd.x, 0, this.fwd.z);
      if (f.lengthSq() < 1e-4) f.set(0, 0, 1);
      this.place(point.clone(), this.supportNormal.clone(), f.normalize().clone());
    } else {
      const s = this.safePoses[this.safePoses.length - 1];
      if (s) this.place(s.point.clone(), Y, s.fwd.clone());
      else {
        const sp = this.level.spawn('start');
        this.place(new Vector3(...sp.position), Y, new Vector3(...sp.forward));
      }
    }
    this.state = 'Recovery';
    this.events.emit('StateChange', { tick: this.tick, from: 'Bail', to: 'Recovery' });
    this.recoveryTimer = this.cfg.recoveryTime;
  }

  private setState(s: SkateStateName): void {
    if (s === this.state) return;
    const from = this.state;
    this.state = s;
    this.events.emit('StateChange', { tick: this.tick, from, to: s });
  }

  // ------------------------------------------------------------------ orientation
  private alignToSupport(dt: number, steerAllowed: boolean): void {
    const cfg = this.cfg;
    const probes = this.sampler.probes;
    const n = this.supportNormal;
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
    if (steerAllowed) this.applyYaw(dt);
    this.updateAxes();

    const vt = this.t2.copy(this.vel).addScaledVector(n, -this.vel.dot(n));
    const ds = vt.length() * dt;
    let k = 0;
    if (this.prevNormalValid && ds > 1e-4) {
      const ang = Math.acos(clamp(this.prevNormal.dot(n), -1, 1));
      const dn = this.t3.copy(n).sub(this.prevNormal);
      k = ((dn.dot(vt) < 0 ? 1 : -1) * ang) / ds;
    }
    this.curvature += (k - this.curvature) * smoothAlpha(dt, cfg.curvatureFilterTau);
    this.prevNormal.copy(n);
    this.prevNormalValid = true;
  }

  /** Air: landing-assist alignment, spins, flips/shove-its, bounded air steering. */
  private airControl(frame: ActionFrame, nearCount: number, dt: number): void {
    const cfg = this.cfg;
    const controllable = this.state === 'Airborne';
    // Flip / shove-it triggers: F held + direction (spec §6).
    if (controllable && this.flipModifier(frame)) {
      if (wasPressed(frame, 'left') || (wasPressed(frame, 'flip') && isHeld(frame, 'left'))) this.tricks.flip(1);
      if (wasPressed(frame, 'right') || (wasPressed(frame, 'flip') && isHeld(frame, 'right'))) this.tricks.flip(-1);
      if (wasPressed(frame, 'push') || (wasPressed(frame, 'flip') && isHeld(frame, 'push'))) this.tricks.shove(1);
      if (wasPressed(frame, 'brake') || (wasPressed(frame, 'flip') && isHeld(frame, 'brake'))) this.tricks.shove(-1);
    }
    const spinIn = controllable ? (isHeld(frame, 'spinLeft') ? 1 : 0) - (isHeld(frame, 'spinRight') ? 1 : 0) : 0;
    const dyaw = this.tricks.update(dt, spinIn, cfg, this.preset.spinSettle);
    if (dyaw !== 0) {
      this.qt.setFromAxisAngle(Y, dyaw);
      this.q.premultiply(this.qt).normalize();
      this.updateAxes();
    }
    // Landing assist: bounded re-orientation toward a nearby surface while descending onto it.
    let target: Vector3 | null = null;
    if (nearCount > 0 && this.vel.dot(this.supportNormal) < 0) target = this.supportNormal;
    else {
      const p = this.sampler.sampleWorldDown(this.com, this.restLength + cfg.landingAssistDistance, this.body);
      if (p.support && this.vel.dot(p.normal) < 0) target = p.normal;
    }
    if (target) this.rotateUpToward(target, cfg.airAlignRate * this.preset.landingAssist * dt);
    this.updateAxes();
  }

  private flipModifier(frame: ActionFrame): boolean {
    return isHeld(frame, 'flip');
  }

  private rotateUpToward(target: Vector3, maxAngle: number): void {
    const dot = clamp(this.up.dot(target), -1, 1);
    const ang = Math.acos(dot);
    if (ang < 1e-6) return;
    const axis = this.t4.crossVectors(this.up, target);
    if (axis.lengthSq() < 1e-12) return;
    axis.normalize();
    this.qt.setFromAxisAngle(axis, Math.min(ang, maxAngle));
    this.q.premultiply(this.qt).normalize();
    this.updateAxes();
  }

  private yawAssistTowardTravel(maxAngle: number): void {
    const n = this.supportNormal;
    const vt = this.t2.copy(this.vel).addScaledVector(n, -this.vel.dot(n));
    if (vt.lengthSq() < 1) return;
    vt.normalize();
    const f = this.t3.copy(this.fwd).addScaledVector(n, -this.fwd.dot(n)).normalize();
    if (f.dot(vt) < 0) vt.negate(); // fakie: align backwards
    const ang = Math.atan2(this.t4.crossVectors(f, vt).dot(n), f.dot(vt));
    this.qt.setFromAxisAngle(n, clamp(ang, -maxAngle, maxAngle));
    this.q.premultiply(this.qt).normalize();
    this.updateAxes();
  }

  private applyYaw(dt: number): void {
    const cfg = this.cfg;
    const n = this.supportNormal;
    const vf = this.vel.dot(this.fwd);
    const speed = Math.abs(vf);
    const wob = this.wobble > 0 ? 0.4 : 1;
    const steerAngle = this.steer * wob * (cfg.maxSteerAngleDeg + (cfg.highSpeedSteerAngleDeg - cfg.maxSteerAngleDeg) * clamp(speed / cfg.steerSpeedFalloff, 0, 1)) * DEG;
    let carve = (-vf * Math.tan(steerAngle)) / cfg.wheelbase;
    const gripLimit = (cfg.lateralGrip * cfg.gravity * Math.max(this.load / (cfg.mass * cfg.gravity), 0.3) * 0.95) / Math.max(speed, 0.1);
    carve = clamp(carve, -Math.min(gripLimit, cfg.maxYawRate), Math.min(gripLimit, cfg.maxYawRate));
    const w = this.state === 'Manual' ? 0 : clamp(1 - speed / cfg.kickturnSpeed, 0, 1);
    const kick = -this.steer * cfg.kickturnYawRate;
    const yaw = w * kick + (1 - w) * carve;
    if (yaw === 0) return;
    this.qt.setFromAxisAngle(n, yaw * dt);
    this.q.premultiply(this.qt).normalize();
  }

  // ------------------------------------------------------------------ ollie / pump / manual
  private handleCrouchPumpOllie(frame: ActionFrame, dt: number): void {
    const cfg = this.cfg;
    this.pumpCooldown = Math.max(0, this.pumpCooldown - dt);
    if (this.jumpBuffer > 0) this.jumpBuffer -= dt;

    // Ollie: hold to crouch (bounded charge), release to pop.
    if (isHeld(frame, 'ollie')) this.ollieCharge = Math.min(cfg.crouchChargeMax, this.ollieCharge + dt);
    if (wasReleased(frame, 'ollie')) {
      const charge = Math.max(this.ollieCharge, cfg.crouchChargeMin); // quick tap still pops (accessibility)
      this.ollieCharge = 0;
      const coyote = this.state === 'Airborne' && this.sinceGrounded <= cfg.coyoteTime && !this.poppedThisSupport;
      if ((this.grounded && !this.poppedThisSupport) || coyote) {
        // A held pump crouch also charges the pop (crouch time is crouch time).
        this.pop(Math.max(charge, this.crouching ? Math.min(this.crouchTime, cfg.crouchChargeMax) : 0));
        // Flip pressed together with the pop is queued (keyboard F+A on release, stick flicks).
        const on = (a: 'flip' | 'left' | 'right' | 'push' | 'brake') => isHeld(frame, a) || wasPressed(frame, a);
        if (on('flip')) {
          if (on('left')) this.tricks.flip(1);
          else if (on('right')) this.tricks.flip(-1);
          else if (on('push')) this.tricks.shove(1);
          else if (on('brake')) this.tricks.shove(-1);
        }
      }
      else if (this.state === 'Airborne') {
        this.jumpBuffer = cfg.jumpBufferTime;
        this.bufferedCharge = charge;
      }
    } else if (!isHeld(frame, 'ollie')) this.ollieCharge = 0;

    // Pump crouch (Shift).
    const held = isHeld(frame, 'pump');
    if (held && !this.crouching) {
      this.crouching = true;
      this.crouchTime = 0;
    } else if (held) this.crouchTime += dt;
    if (wasReleased(frame, 'pump') && this.crouching) {
      this.crouching = false;
      this.tryPump(this.crouchTime);
    } else if (!held) this.crouching = false;

    if (this.state === 'Grounded' || this.state === 'Crouched') {
      this.setState(this.crouching || isHeld(frame, 'ollie') ? 'Crouched' : 'Grounded');
    }
  }

  /** Ollie impulse mainly along the support normal, blended with world up (spec §5.5). */
  private pop(charge: number): void {
    const cfg = this.cfg;
    const n = this.contactCount > 0 ? this.supportNormal : this.lastSupportNormal;
    const dir = this.t1.copy(n).multiplyScalar(1 - cfg.popUpBlend).addScaledVector(Y, cfg.popUpBlend).normalize();
    if (dir.dot(n) < 0.2) dir.copy(n); // never through the surface on steep walls
    const k = clamp((charge - cfg.crouchChargeMin) / (cfg.crouchChargeMax - cfg.crouchChargeMin), 0, 1);
    const popSpeed = cfg.popSpeedMin + (cfg.popSpeedMax - cfg.popSpeedMin) * k;
    const vn = this.vEst.dot(dir);
    const target = Math.max(vn, 0) + popSpeed;
    this.addImpulse(dir, cfg.mass * (target - vn), 'pop');
    this.poppedThisSupport = true;
    this.popLockout = cfg.popLockout;
    this.crouching = false;
    this.takeoff('pop');
  }

  private handleManual(frame: ActionFrame, dt: number): void {
    const cfg = this.cfg;
    const mod = isHeld(frame, 'manual');
    if ((this.state === 'Grounded' || this.state === 'Crouched') && mod && this.vel.length() >= cfg.manualMinSpeed && this.wobble <= 0) {
      if (wasPressed(frame, 'push') || (wasPressed(frame, 'manual') && isHeld(frame, 'push'))) this.enterManual('nose');
      else if (wasPressed(frame, 'brake') || (wasPressed(frame, 'manual') && isHeld(frame, 'brake'))) this.enterManual('tail');
    }
    if (this.state !== 'Manual') return;
    // Balance: an unstable equilibrium; W leans toward the nose, S toward the tail.
    const input = (isHeld(frame, 'push') ? 1 : 0) - (isHeld(frame, 'brake') ? 1 : 0);
    const a = this.preset.manualAssist;
    const terrain = this.curvature * 0.8; // transitions disturb the balance
    const acc = cfg.manualInstability * this.manualBalance + input * cfg.manualControl * 0.35 + terrain - a * (2.2 * this.manualVel + 3 * this.manualBalance);
    this.manualVel += acc * dt;
    this.manualBalance += this.manualVel * dt;
    const why = !mod ? 'release' : Math.abs(this.manualBalance) > cfg.manualLimit ? 'balance' : this.vel.length() < cfg.manualMinSpeed * 0.5 ? 'slow' : '';
    if (why) {
      if (why === 'balance') this.wobble = cfg.wobbleTime;
      this.exitManual();
      this.setState('Grounded');
    }
  }

  private enterManual(type: 'nose' | 'tail'): void {
    this.manualType = type;
    // Small deterministic initial lean toward the lifted end, so balance must be held.
    this.manualBalance = type === 'nose' ? 0.08 : -0.08;
    this.manualVel = 0;
    this.manualStart = this.tick;
    this.setState('Manual');
  }

  private manualStart = 0;
  private exitManual(): void {
    const seconds = (this.tick - this.manualStart) * (1 / this.cfg.fixedHz);
    if (seconds >= 0.5) this.pending.push({ name: this.manualType === 'nose' ? 'nose manual' : 'manual', spinDeg: 0, flips: 0, airTime: 0, grindTime: seconds });
    if (this.state === 'Manual' && seconds >= 0.5) this.bank();
    this.manualBalance = 0;
    this.manualVel = 0;
  }

  /** Bounded positive work from a crouch->extend in a concave transition (spec §5.4). */
  private tryPump(crouchTime: number): void {
    const cfg = this.cfg;
    if (!this.grounded || this.pumpCooldown > 0) return;
    const n = this.supportNormal;
    const vt = this.t2.copy(this.vEst).addScaledVector(n, -this.vEst.dot(n));
    const s = vt.length();
    if (s < 0.3) return;
    const scale = this.preset.pumpTimingWindowScale;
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

  // ------------------------------------------------------------------ grinds
  /** Rail capture: valid candidate + intent (G held, or auto in the Flow preset). */
  private tryCaptureRail(frame: ActionFrame): boolean {
    const cfg = this.cfg;
    const intent = isHeld(frame, 'grind') || this.preset.autoGrind;
    if (!intent || this.rails.rails.length === 0) return false;
    // Truck contact point: just under the trucks.
    const contact = this.t1.copy(this.com).addScaledVector(this.up, -(cfg.rideHeight - 0.05));
    const cand = this.rails.find(contact, this.vel, this.fwd, {
      capture: cfg.grindCaptureDistance * this.preset.railCaptureScale,
      headingTolDeg: cfg.grindHeadingTolDeg,
      minSpeed: cfg.grindMinSpeed,
      ignore: (id) => this.railCooldown.has(id),
    });
    if (!cand || !this.railVisible(cand)) return false;
    this.enterGrind(cand);
    return true;
  }

  /** Never snap across walls: the rail top must be visible from the COM (rails excluded). */
  private railVisible(c: GrindCandidate): boolean {
    const top = c.rail.pointAt(c.s, this.t2);
    const d = this.t3.subVectors(top, this.com);
    const len = d.length();
    if (len < 1e-4) return true;
    d.multiplyScalar(1 / len);
    const o = this.ray.origin, dir = this.ray.dir;
    o.x = this.com.x; o.y = this.com.y; o.z = this.com.z;
    dir.x = d.x; dir.y = d.y; dir.z = d.z;
    const hit = this.world.castRay(this.ray, len - 0.02, true, undefined, this.queryGroups, undefined, this.body, this.notRail);
    return !hit;
  }

  private enterGrind(c: GrindCandidate): void {
    const t = c.rail.tangentAt(c.s, this.t2);
    const tricks = this.tricks;
    const name = tricks.trickName();
    if (name && name !== 'ollie') this.pending.push({ name, spinDeg: Math.round((tricks.yaw * 180) / Math.PI), flips: tricks.completedFlips, airTime: this.airTime });
    const facing: 1 | -1 = c.grind === '5050' ? (this.fwd.dot(t) >= 0 ? 1 : -1) : (this.t3.crossVectors(Y, t).dot(this.fwd) >= 0 ? 1 : -1);
    this.grind = { rail: c.rail, s: c.s, v: c.speed, type: c.grind, facing, blend: 0, from: this.com.clone(), time: 0 };
    this.tricks.reset();
    this.deckOffset.identity();
    this.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    this.setState('Grinding');
    this.events.emit('RailEnter', { tick: this.tick, railId: c.rail.id, grind: c.grind });
  }

  /** Rail state: arc length s, signed speed, gravity along the tangent and friction (spec §5.7). */
  private grindStep(frame: ActionFrame, dt: number): void {
    const cfg = this.cfg;
    const g = this.grind!;
    const rail = g.rail;
    g.time += dt;
    const t = rail.tangentAt(g.s, this.t2);
    const mu = g.type === '5050' ? cfg.grindFriction5050 : cfg.grindFrictionSlide;
    const gAlong = -cfg.gravity * t.y; // gravity projected on the tangent
    const normalG = cfg.gravity * Math.sqrt(Math.max(0, 1 - t.y * t.y));
    const friction = Math.min(Math.abs(g.v) / dt, mu * normalG) * Math.sign(g.v);
    g.v += (gAlong - friction - cfg.dragCoeff * g.v * Math.abs(g.v)) * dt;
    g.s += g.v * dt;

    const wantsOllie = wasReleased(frame, 'ollie');
    if (isHeld(frame, 'ollie')) this.ollieCharge = Math.min(cfg.crouchChargeMax, this.ollieCharge + dt);
    let exit: 'end' | 'ollie' | 'slow' | '' = '';
    if (g.s <= 0 || g.s >= rail.length) exit = 'end';
    else if (wantsOllie) exit = 'ollie';
    else if (Math.abs(g.v) < 0.15) exit = 'slow';

    // Target pose: COM above the rail top, board heading from the tangent.
    const s = clamp(g.s, 0, rail.length);
    const top = rail.pointAt(s, this.t3);
    const upR = this.t4.copy(Y).addScaledVector(t, -t.y).normalize();
    const target = this.t1.copy(top).addScaledVector(upR, cfg.rideHeight - 0.05);
    if (g.blend < cfg.grindCaptureBlend) {
      g.blend += dt;
      target.lerpVectors(g.from, target.clone(), clamp(g.blend / cfg.grindCaptureBlend, 0, 1));
    }
    const fwd = g.type === '5050' ? t.clone().multiplyScalar(g.facing) : new Vector3().crossVectors(upR, t).multiplyScalar(g.facing);
    basisToQuat(new Vector3().crossVectors(upR, fwd), upR, fwd, this.q);
    this.updateAxes();

    // Swept clearance along the rail (spec: obstruction ends the grind).
    if (!exit) {
      const d = this.vEst.subVectors(target, this.com);
      const len = d.length();
      if (len > 1e-4) {
        const hit = this.world.castShape(
          { x: this.com.x, y: this.com.y, z: this.com.z }, { x: 0, y: 0, z: 0, w: 1 },
          { x: d.x / len, y: d.y / len, z: d.z / len }, this.collider.shape, 0, len, false,
          undefined, this.queryGroups, this.collider, this.body, this.notRail,
        );
        if (hit) {
          this.exitGrind('obstruction', true);
          return;
        }
      }
      this.body.setNextKinematicTranslation({ x: target.x, y: target.y, z: target.z });
      this.load = cfg.mass * cfg.gravity;
      return;
    }
    this.exitGrind(exit, true);
  }

  private exitGrind(reason: 'end' | 'ollie' | 'slow' | 'obstruction', emit: boolean): void {
    const g = this.grind;
    if (!g) return;
    const t = g.rail.tangentAt(clamp(g.s, 0, g.rail.length), this.t2).clone();
    const vel = t.clone().multiplyScalar(g.v);
    if (reason === 'slow') vel.addScaledVector(new Vector3().crossVectors(Y, t).normalize(), 0.6); // fall off the side
    this.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    this.body.setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true);
    this.vel.copy(vel);
    this.vEst.copy(vel);
    this.railCooldown.set(g.rail.id, this.cfg.grindRecaptureCooldown);
    this.grind = null;
    if (emit) this.events.emit('RailExit', { tick: this.tick, railId: g.rail.id, reason, duration: g.time });
    if (g.time >= 0.25) this.pending.push({ name: g.type === '5050' ? '50-50' : 'boardslide', spinDeg: 0, flips: 0, airTime: 0, grindTime: g.time });
    if (g.type === 'boardslide') {
      // Turn the board back in line with travel on the way out (bounded, by the rider).
      const f = this.t3.copy(this.fwd);
      const along = f.dot(t) >= 0 ? t : t.clone().negate();
      basisToQuat(new Vector3().crossVectors(this.up, along), this.up, along, this.q);
      this.updateAxes();
    }
    if (reason === 'obstruction') {
      this.state = 'Airborne';
      this.bail('rail obstruction');
      return;
    }
    this.state = 'Airborne';
    this.events.emit('StateChange', { tick: this.tick, from: 'Grinding', to: 'Airborne' });
    this.tricks.start(reason === 'ollie');
    this.sinceGrounded = Infinity;
    this.poppedThisSupport = true;
    if (reason === 'ollie') {
      this.J.set(0, 0, 0);
      const k = clamp((this.ollieCharge - this.cfg.crouchChargeMin) / (this.cfg.crouchChargeMax - this.cfg.crouchChargeMin), 0, 1);
      this.addImpulse(Y, this.cfg.mass * (this.cfg.popSpeedMin + (this.cfg.popSpeedMax - this.cfg.popSpeedMin) * k), 'pop');
      this.ollieCharge = 0;
      this.body.applyImpulse({ x: this.J.x, y: this.J.y, z: this.J.z }, true);
      this.J.set(0, 0, 0);
      this.events.emit('Takeoff', { tick: this.tick, speed: vel.length(), reason: 'pop' });
    }
  }

  // ------------------------------------------------------------------ forces
  private groundForces(frame: ActionFrame, dt: number): void {
    const cfg = this.cfg;
    const m = cfg.mass;
    const n = this.supportNormal;
    const probes = this.sampler.probes;
    const surf = surfaceProfiles[this.surface] ?? surfaceProfiles.concrete;
    const controllable = this.state !== 'Bail' && this.state !== 'Recovery';

    // Suspension: one spring/damper along the gradient of the distance field (closest
    // surface point -> COM). A force along grad(d) derives from a potential U(d), so the
    // support is conservative (only the damper removes energy). Falls back to the probe
    // normal near walls/edges where the closest point is not floor. Rails never support.
    let dist = Infinity;
    const nS = this.t2;
    const proj = this.world.projectPoint(this.com, true, undefined, this.queryGroups, undefined, this.body, this.notRail);
    if (proj) {
      nS.set(this.com.x - proj.point.x, this.com.y - proj.point.y, this.com.z - proj.point.z);
      dist = nS.length();
      if (dist > 1e-4) nS.multiplyScalar(1 / dist);
      if (dist <= 1e-4 || proj.isInside || nS.dot(n) < this.compatDot) dist = Infinity;
    }
    if (dist === Infinity) {
      nS.copy(n);
      let sum = 0, cnt = 0;
      for (const p of probes) if (p.support) { sum += p.distance * Math.max(0.2, -p.dir.dot(n)); cnt++; }
      dist = cnt ? sum / cnt : Infinity;
    }
    const vn = this.hasPrevCom ? this.t3.copy(this.com).sub(this.prevCom).dot(nS) / dt : this.vEst.dot(nS);
    const fMax = cfg.maxSuspensionForceG * m * cfg.gravity;
    const load = dist < this.restLength ? clamp(this.k * (this.restLength - dist) - this.c * vn, 0, fMax) : 0;
    this.load = load;
    this.addImpulse(nS, load * dt, 'suspension');
    const loadFactor = load / (m * cfg.gravity);

    const fT = this.fT.copy(this.fwd).addScaledVector(n, -this.fwd.dot(n));
    if (fT.lengthSq() < 1e-8) fT.copy(this.fwd);
    fT.normalize();
    const lT = this.lT.crossVectors(n, fT);

    // Rolling resistance (more in a manual; a tumbling bail scrubs speed fast).
    let vf = this.vEst.dot(fT);
    let rollDecel = cfg.rollingDecel * surf.roll * clamp(loadFactor, 0, 3);
    if (this.state === 'Manual') rollDecel += cfg.manualExtraDecel;
    this.addImpulse(fT, -Math.sign(vf) * Math.min(Math.abs(vf), rollDecel * dt) * m, 'roll');
    if (this.state === 'Bail') {
      const sp = this.vEst.length();
      if (sp > 1e-4) this.addImpulse(this.t3.copy(this.vEst).addScaledVector(n, -this.vEst.dot(n)).normalize(), -Math.min(sp, cfg.bailDecel * dt) * m, 'bail');
    }

    vf = this.vEst.dot(fT);
    if (controllable && this.state !== 'Manual' && isHeld(frame, 'brake') && !isHeld(frame, 'manual') && !isHeld(frame, 'flip')) {
      const b = cfg.brakeDecel * clamp(loadFactor, 0.3, 1.5);
      this.addImpulse(fT, -Math.sign(vf) * Math.min(Math.abs(vf), b * dt) * m, 'brake');
    }

    if (controllable && this.state !== 'Manual') this.updatePush(frame, dt, fT);
    else this.pushRemaining = 0;

    // Lateral grip opposing slip, capped by normal load and surface friction.
    const vl = this.vEst.dot(lT);
    const need = -m * vl;
    const cap = cfg.lateralGrip * surf.grip * load * dt * (this.state === 'Bail' ? 0.5 : 1);
    const jl = clamp(need, -cap, cap);
    this.addImpulse(lT, jl, 'grip');
    this.slip = Math.abs(vl - jl / m);
    this.slipping = this.slip > cfg.slipVisualThreshold;
  }

  private updatePush(frame: ActionFrame, dt: number, fT: Vector3): void {
    const cfg = this.cfg;
    this.sincePush += dt;
    const blocked = this.crouching || isHeld(frame, 'manual') || isHeld(frame, 'flip') || isHeld(frame, 'ollie');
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

  private airForces(): void {
    this.load = 0;
    this.slip = 0;
    this.slipping = false;
  }

  /** Bounded air steering: lateral acceleration only, never a reversal (spec §5.5). */
  private airSteer(frame: ActionFrame, dt: number): void {
    if (this.state !== 'Airborne' || isHeld(frame, 'flip')) return;
    const s = frame.steer;
    if (s === 0) return;
    const h = this.t3.set(this.vEst.x, 0, this.vEst.z);
    if (h.lengthSq() < 0.25) return;
    const lat = this.t4.crossVectors(Y, h.normalize()); // left of travel
    this.addImpulse(lat, -s * this.cfg.airSteerAccel * dt * this.cfg.mass, 'air');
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

  // ------------------------------------------------------------------ deck + safe pose
  /** Deck orientation relative to the rider: shove-it yaw, flip roll, manual pitch. */
  private updateDeckOffset(): void {
    const tr = this.tricks;
    this.deckOffset.setFromAxisAngle(Y, tr.deckYaw);
    if (tr.roll !== 0) this.deckOffset.multiply(this.qd.setFromAxisAngle(new Vector3(0, 0, 1), tr.roll));
    if (this.state === 'Manual') {
      const pitch = this.cfg.manualPitchDeg * DEG * (this.manualType === 'nose' ? 1 : -1) * (1 + 0.3 * this.manualBalance);
      this.deckOffset.multiply(this.qd.setFromAxisAngle(new Vector3(1, 0, 0), pitch));
    }
  }

  /** Remember stable, clear grounded poses for bail recovery (spec §5.6). */
  private updateSafePose(dt: number): void {
    const stable = this.state === 'Grounded' && this.contactCount === 4 && this.supportNormal.y > 0.9 && this.wobble <= 0 && this.vel.length() < 9;
    this.stableTime = stable ? this.stableTime + dt : 0;
    this.safeTimer -= dt;
    if (!stable || this.stableTime < 0.3 || this.safeTimer > 0) return;
    this.safeTimer = this.cfg.safePoseInterval;
    const fwd = new Vector3(this.vel.x, 0, this.vel.z);
    if (fwd.lengthSq() < 0.04) fwd.set(this.fwd.x, 0, this.fwd.z);
    this.safePoses.push({ point: this.com.clone().addScaledVector(this.supportNormal, -this.cfg.rideHeight), fwd: fwd.normalize() });
    if (this.safePoses.length > 4) this.safePoses.shift();
  }

  // ------------------------------------------------------------------ helpers
  private updateAxes(): void {
    this.up.set(0, 1, 0).applyQuaternion(this.q);
    this.fwd.set(0, 0, 1).applyQuaternion(this.q);
    this.left.set(1, 0, 0).applyQuaternion(this.q);
  }

  dispose(): void {
    this.world.removeRigidBody(this.body);
  }
}

/** Rotation matrix with columns x, y, z -> quaternion. */
export function basisToQuat(x: Vector3, y: Vector3, z: Vector3, out: Quaternion): void {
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
