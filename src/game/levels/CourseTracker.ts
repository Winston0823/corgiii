import { Vector3 } from 'three';
import type { CourseData } from './LevelCollision';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';

export type Medal = 'gold' | 'silver' | 'bronze' | null;

export interface CourseHud {
  id: string;
  name: string;
  state: 'idle' | 'running' | 'finished';
  time: number;
  next: number;
  total: number;
  best: number | null;
  medal: Medal;
  newBest: boolean;
}

/** Best times survive reloads; storage may be unavailable (private mode) — then they don't. */
export interface BestTimeStore {
  get(id: string): number | null;
  set(id: string, t: number): void;
}

export const localBestTimes = (storage: Pick<Storage, 'getItem' | 'setItem'> | null): BestTimeStore => ({
  get(id) {
    try {
      const v = Number(storage?.getItem(`corgi-skate:best:${id}`));
      return Number.isFinite(v) && v > 0 ? v : null;
    } catch {
      return null;
    }
  },
  set(id, t) {
    try {
      storage?.setItem(`corgi-skate:best:${id}`, t.toFixed(3));
    } catch { /* storage unavailable */ }
  },
});

/**
 * Optional platforming course (spec §8): the timer starts when the rider reaches the first
 * checkpoint, checkpoints must be passed in order, falling below the course deck respawns at
 * the last checkpoint (the clock keeps running), finishing banks a medal and a best time.
 * Pure simulation-tick logic: no rendering, deterministic under replay.
 */
export class CourseTracker {
  state: CourseHud['state'] = 'idle';
  time = 0;
  next = 0;
  medal: Medal = null;
  newBest = false;
  private finishedFor = 0;
  private readonly cps: Array<{ id: string; p: Vector3; f: Vector3; r: number }>;

  constructor(
    readonly course: CourseData,
    private readonly events: EventBus<GameEvents>,
    private readonly best: BestTimeStore,
    private readonly rideHeight: number,
  ) {
    this.cps = [...course.checkpoints].sort((a, b) => a.order - b.order).map((c) => ({ id: c.id, p: new Vector3(...c.position), f: new Vector3(...c.forward), r: c.radius }));
  }

  /** Where to put the rider for a respawn while running (last passed checkpoint). */
  get respawnPoint(): { position: Vector3; forward: Vector3; id: string } {
    const c = this.cps[Math.max(0, this.next - 1)];
    return { position: c.p, forward: c.f, id: c.id };
  }

  get startPoint() {
    return { position: this.cps[0].p, forward: this.cps[0].f };
  }

  /** Advance one sim tick with the rider COM. Returns true when the rider must be respawned. */
  step(com: Vector3, dt: number, tick: number): boolean {
    const id = this.course.id;
    if (this.state === 'finished') {
      this.finishedFor += dt;
      if (this.finishedFor > 5) this.state = 'idle';
    }
    if (this.state !== 'running') {
      if (this.near(com, 0)) {
        this.state = 'running';
        this.time = 0;
        this.next = 1;
        this.medal = null;
        this.newBest = false;
        this.events.emit('CourseStart', { tick, courseId: id });
        this.events.emit('Checkpoint', { tick, id: this.cps[0].id, time: 0 });
      }
      return false;
    }
    this.time += dt;
    if (this.near(com, this.next)) {
      this.events.emit('Checkpoint', { tick, id: this.cps[this.next].id, time: this.time });
      this.next++;
      if (this.next >= this.cps.length) {
        this.finish(tick);
        return false;
      }
    }
    // Fell off the course: back to the last checkpoint, clock still running.
    if (com.y - this.rideHeight < this.course.fallY) {
      this.events.emit('CourseRespawn', { tick, courseId: id, checkpointId: this.respawnPoint.id });
      return true;
    }
    // Wandered away from the course entirely: abandon the run.
    if (com.distanceTo(this.cps[this.next].p) > 40) this.state = 'idle';
    return false;
  }

  abandon(): void {
    this.state = 'idle';
  }

  private near(com: Vector3, i: number): boolean {
    const c = this.cps[i];
    return Math.hypot(com.x - c.p.x, com.z - c.p.z) < c.r && Math.abs(com.y - this.rideHeight - c.p.y) < 1.2;
  }

  private finish(tick: number): void {
    const t = this.time;
    const prev = this.best.get(this.course.id);
    this.newBest = prev === null || t < prev;
    if (this.newBest) this.best.set(this.course.id, t);
    const p = this.course.parTimes;
    this.medal = t <= p.gold ? 'gold' : t <= p.silver ? 'silver' : t <= p.bronze ? 'bronze' : null;
    this.state = 'finished';
    this.finishedFor = 0;
    this.events.emit('CourseFinish', { tick, courseId: this.course.id, time: t, best: this.newBest ? t : prev!, medal: this.medal, newBest: this.newBest });
  }

  hud(): CourseHud {
    return {
      id: this.course.id, name: this.course.name, state: this.state, time: this.time, next: this.next, total: this.cps.length,
      best: this.best.get(this.course.id), medal: this.medal, newBest: this.newBest,
    };
  }
}
