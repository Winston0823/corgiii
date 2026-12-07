import { Quaternion, Vector3 } from 'three';
import { physicsConfig, type PhysicsConfig } from '../../config/physics';
import { EventBus } from './EventBus';
import type { GameEvents } from './events';
import { PhysicsWorld, initRapier } from '../physics/PhysicsWorld';
import { LevelCollision, type LevelCollisionData } from '../levels/LevelCollision';
import { BoardMotor } from '../skate/BoardMotor';
import { type ActionFrame, wasPressed } from '../input/actions';
import type { SkateStateName } from '../skate/SkateState';
import { CourseTracker, type BestTimeStore } from '../levels/CourseTracker';

const memoryBest = (): BestTimeStore => {
  const m = new Map<string, number>();
  return { get: (id) => m.get(id) ?? null, set: (id, t) => void m.set(id, t) };
};

/** Immutable-by-convention state published once per tick for the renderer (spec §4). */
export interface SimSnapshot {
  tick: number;
  position: Vector3;
  quaternion: Quaternion;
  /** Deck orientation (rider orientation x flip/shove/manual offset). */
  deckQuaternion: Quaternion;
  velocity: Vector3;
  state: SkateStateName;
  speed: number;
  contacts: number;
  supportNormal: Vector3;
  load: number;
  slip: number;
  crouching: boolean;
  curvature: number;
  energy: number;
  pumpWork: number;
  pushWork: number;
  surface: string;
  ollieCharge: number;
  wobble: number;
  manualBalance: number;
  grind: { railId: string; type: string; s: number; speed: number } | null;
  air: { spinDeg: number; rollDeg: number; deckYawDeg: number; spinRate: number };
  landing: string;
  probes: Array<{ origin: Vector3; point: Vector3; hit: boolean; support: boolean }>;
}

export const createSnapshot = (): SimSnapshot => ({
  tick: 0, position: new Vector3(), quaternion: new Quaternion(), deckQuaternion: new Quaternion(), velocity: new Vector3(), state: 'Spawn',
  ollieCharge: 0, wobble: 0, manualBalance: 0, grind: null, air: { spinDeg: 0, rollDeg: 0, deckYawDeg: 0, spinRate: 0 }, landing: '',
  speed: 0, contacts: 0, supportNormal: new Vector3(0, 1, 0), load: 0, slip: 0, crouching: false, curvature: 0,
  energy: 0, pumpWork: 0, pushWork: 0, surface: 'concrete',
  probes: Array.from({ length: 4 }, () => ({ origin: new Vector3(), point: new Vector3(), hit: false, support: false })),
});

export function copySnapshot(src: SimSnapshot, dst: SimSnapshot): void {
  dst.tick = src.tick;
  dst.position.copy(src.position);
  dst.quaternion.copy(src.quaternion);
  dst.deckQuaternion.copy(src.deckQuaternion);
  dst.ollieCharge = src.ollieCharge;
  dst.wobble = src.wobble;
  dst.manualBalance = src.manualBalance;
  dst.grind = src.grind ? { ...src.grind } : null;
  dst.air = { ...src.air };
  dst.landing = src.landing;
  dst.velocity.copy(src.velocity);
  dst.state = src.state;
  dst.speed = src.speed;
  dst.contacts = src.contacts;
  dst.supportNormal.copy(src.supportNormal);
  dst.load = src.load;
  dst.slip = src.slip;
  dst.crouching = src.crouching;
  dst.curvature = src.curvature;
  dst.energy = src.energy;
  dst.pumpWork = src.pumpWork;
  dst.pushWork = src.pushWork;
  dst.surface = src.surface;
  for (let i = 0; i < 4; i++) {
    const a = src.probes[i], b = dst.probes[i];
    b.origin.copy(a.origin);
    b.point.copy(a.point);
    b.hit = a.hit;
    b.support = a.support;
  }
}

/**
 * Single owner of simulation state. Runs headless (Node tests) or in the browser.
 * Tick order (spec §5.8): input edges -> support query -> state -> forces -> step -> publish.
 */
export class Simulation {
  readonly events = new EventBus<GameEvents>();
  readonly physics: PhysicsWorld;
  readonly level: LevelCollision;
  readonly board: BoardMotor;
  readonly dt: number;
  tick = 0;
  spawnId: string;
  /** Optional challenge course of this level (first one), tracked on sim ticks. */
  readonly course: CourseTracker | null;

  private constructor(data: LevelCollisionData, readonly cfg: PhysicsConfig, spawnId: string, best: BestTimeStore) {
    this.dt = 1 / cfg.fixedHz;
    this.physics = new PhysicsWorld(cfg.gravity, this.dt);
    this.level = new LevelCollision(this.physics.world, data);
    this.physics.world.step(); // build scene-query structures so the first tick sees the level
    this.board = new BoardMotor(this.physics.world, this.level, this.events, cfg);
    this.spawnId = spawnId;
    this.course = data.courses?.length ? new CourseTracker(data.courses[0], this.events, best, cfg.rideHeight) : null;
    this.reset(spawnId, 'spawn');
  }

  static async create(data: LevelCollisionData, opts: { cfg?: PhysicsConfig; spawnId?: string; bestTimes?: BestTimeStore } = {}): Promise<Simulation> {
    await initRapier();
    return new Simulation(data, opts.cfg ?? physicsConfig, opts.spawnId ?? data.spawns[0]?.id ?? 'start', opts.bestTimes ?? memoryBest());
  }

  reset(spawnId = this.spawnId, reason: 'manual' | 'outOfBounds' | 'spawn' = 'manual'): void {
    // Mid-course, a reset (or falling out of the world) goes back to the last checkpoint.
    if (reason !== 'spawn' && this.course?.state === 'running') {
      this.respawnOnCourse();
      return;
    }
    const s = this.level.spawn(spawnId);
    this.spawnId = s.id;
    this.board.place(new Vector3(...s.position), new Vector3(0, 1, 0), new Vector3(...s.forward));
    this.events.emit('Reset', { tick: this.tick, spawnId: s.id, reason });
  }

  private respawnOnCourse(): void {
    const r = this.course!.respawnPoint;
    this.board.place(r.position.clone(), new Vector3(0, 1, 0), r.forward.clone());
    this.events.emit('Reset', { tick: this.tick, spawnId: r.id, reason: 'manual' });
  }

  /** Teleport to the course start (menu "go to course"); the run starts on arrival. */
  goToCourse(): void {
    if (!this.course) return;
    this.course.abandon();
    const sp = this.level.data.spawns.find((s) => s.id === 'course_start');
    if (sp) this.reset(sp.id, 'manual');
  }

  nextSpawn(): void {
    this.course?.abandon();
    const list = this.level.data.spawns;
    const i = list.findIndex((s) => s.id === this.spawnId);
    this.reset(list[(i + 1) % list.length].id, 'manual');
  }

  step(frame: ActionFrame): void {
    if (wasPressed(frame, 'reset')) this.reset(this.spawnId, 'manual');
    if (wasPressed(frame, 'spawnNext')) this.nextSpawn();
    this.board.preStep(frame, this.dt, this.tick);
    this.physics.step();
    this.board.postStep(this.dt);
    this.tick++;
    if (this.course && this.board.state !== 'Spawn' && this.course.step(this.board.com, this.dt, this.tick)) this.respawnOnCourse();
    if (this.board.com.y < this.level.data.resetBelowY) this.reset(this.spawnId, 'outOfBounds');
  }

  get energy(): number {
    const b = this.board;
    return 0.5 * b.mass * b.velKin.lengthSq() + b.mass * this.cfg.gravity * b.com.y;
  }

  snapshot(out: SimSnapshot): SimSnapshot {
    const b = this.board;
    out.tick = this.tick;
    out.position.copy(b.com);
    out.quaternion.copy(b.q);
    out.deckQuaternion.copy(b.q).multiply(b.deckOffset);
    out.ollieCharge = b.ollieCharge;
    out.wobble = b.wobble;
    out.manualBalance = b.manualBalance;
    out.grind = b.grind ? { railId: b.grind.rail.id, type: b.grind.type, s: b.grind.s, speed: b.grind.v } : null;
    const r2d = 180 / Math.PI;
    out.air = { spinDeg: b.tricks.yaw * r2d, rollDeg: b.tricks.roll * r2d, deckYawDeg: b.tricks.deckYaw * r2d, spinRate: b.tricks.spinRate };
    out.landing = `${b.lastLanding.quality}${b.lastLanding.reasons.length ? ' (' + b.lastLanding.reasons.join(', ') + ')' : ''}`;
    out.velocity.copy(b.velKin);
    out.state = b.state;
    out.speed = b.velKin.length();
    out.contacts = b.contactCount;
    out.supportNormal.copy(b.supportNormal);
    out.load = b.load;
    out.slip = b.slip;
    out.crouching = b.crouching;
    out.curvature = b.curvature;
    out.energy = this.energy;
    out.pumpWork = b.pumpWork;
    out.pushWork = b.pushWork;
    out.surface = b.surface;
    b.sampler.probes.forEach((p, i) => {
      const o = out.probes[i];
      o.origin.copy(p.origin);
      o.hit = p.hit;
      o.support = p.support;
      if (p.hit) o.point.copy(p.point);
      else o.point.copy(p.origin).addScaledVector(p.dir, b.springRestLength);
    });
    return out;
  }

  dispose(): void {
    this.events.clear();
    this.board.dispose();
    this.level.dispose();
    this.physics.dispose();
  }
}
