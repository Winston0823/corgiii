import RAPIER from '@dimforge/rapier3d-compat';

export { RAPIER };

/** Collision group bits (spec §4 physics adapter). */
export const Groups = {
  WORLD: 1 << 0,
  PLAYER: 1 << 1,
  SENSOR: 1 << 2,
} as const;

/** Rapier InteractionGroups: high 16 bits membership, low 16 bits filter. */
export const interaction = (membership: number, filter: number) => ((membership & 0xffff) << 16) | (filter & 0xffff);

let initPromise: Promise<void> | null = null;
/** Initialise the Rapier WASM module once (works in browsers and Node). */
export function initRapier(): Promise<void> {
  if (!initPromise) initPromise = RAPIER.init();
  return initPromise;
}

/** Thin owner of the Rapier world. One authority: only the simulation steps it. */
export class PhysicsWorld {
  readonly world: RAPIER.World;
  private eventQueue: RAPIER.EventQueue;

  constructor(gravity: number, dt: number) {
    this.world = new RAPIER.World({ x: 0, y: -gravity, z: 0 });
    this.world.timestep = dt;
    this.eventQueue = new RAPIER.EventQueue(true);
  }

  step(): void {
    this.world.step(this.eventQueue);
    this.eventQueue.drainContactForceEvents(() => {});
    this.eventQueue.drainCollisionEvents(() => {});
  }

  dispose(): void {
    this.eventQueue.free();
    this.world.free();
  }
}
