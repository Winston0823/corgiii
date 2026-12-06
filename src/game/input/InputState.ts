import { actionBit, type Action, type ActionFrame } from './actions';

/**
 * Device-agnostic action state. Sources call press/release with timestamps;
 * edges are latched until a simulation tick consumes them, so a tap shorter
 * than a render frame (or between ticks) is never lost (spec §4).
 */
export class InputState {
  private held = 0;
  private pressedLatch = 0;
  private releasedLatch = 0;
  private analogSteer: number | null = null;
  /** Timestamp (ms, performance.now) of the last press per action, for gesture buffers. */
  readonly lastPress = new Map<Action, number>();
  lastDevice: 'keyboard' | 'gamepad' = 'keyboard';

  press(a: Action, t: number): void {
    const bit = actionBit[a];
    if (this.held & bit) return; // key repeat
    this.held |= bit;
    this.pressedLatch |= bit;
    this.lastPress.set(a, t);
  }

  release(a: Action): void {
    const bit = actionBit[a];
    if (!(this.held & bit)) return;
    this.held &= ~bit;
    this.releasedLatch |= bit;
  }

  setAnalogSteer(v: number | null): void {
    this.analogSteer = v;
  }

  isHeld(a: Action): boolean {
    return (this.held & actionBit[a]) !== 0;
  }

  /** Build the frame for one simulation tick and clear consumed edges. */
  consumeFrame(out: ActionFrame): ActionFrame {
    out.held = this.held;
    out.pressed = this.pressedLatch;
    out.released = this.releasedLatch;
    const digital = (this.held & actionBit.right ? 1 : 0) - (this.held & actionBit.left ? 1 : 0);
    out.steer = digital !== 0 ? digital : (this.analogSteer ?? 0);
    this.pressedLatch = 0;
    this.releasedLatch = 0;
    return out;
  }

  /** Release everything (window blur / pause) so keys never stick. */
  clear(): void {
    this.releasedLatch |= this.held;
    this.held = 0;
    this.pressedLatch = 0;
    this.analogSteer = null;
  }
}
