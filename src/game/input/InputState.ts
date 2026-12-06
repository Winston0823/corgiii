import { actionBit, type Action, type ActionFrame } from './actions';

/**
 * Device-agnostic action state. Sources call press/release with timestamps; an action is
 * held while any source holds it (keyboard, pad buttons, pad stick, gestures). Edges are
 * latched until a simulation tick consumes them, so a tap shorter than a render frame (or
 * between ticks) is never lost (spec §4). Actions in `toggles` flip on each press
 * (accessibility toggle mode, spec §6).
 */
export class InputState {
  private held = 0;
  private pressedLatch = 0;
  private releasedLatch = 0;
  private analogSteer: number | null = null;
  private holders = new Map<Action, Set<string>>();
  readonly toggles = new Set<Action>();
  /** Timestamp (ms, performance.now) of the last press per action, for gesture buffers. */
  readonly lastPress = new Map<Action, number>();
  lastDevice: 'keyboard' | 'gamepad' = 'keyboard';

  press(a: Action, t: number, source = 'kb'): void {
    if (this.toggles.has(a)) {
      if (this.isHeld(a)) this.forceRelease(a);
      else this.addHolder(a, 'toggle', t);
      return;
    }
    this.addHolder(a, source, t);
  }

  release(a: Action, source = 'kb'): void {
    if (this.toggles.has(a)) return; // toggled actions release on the next press
    const set = this.holders.get(a);
    if (!set || !set.delete(source) || set.size > 0) return;
    this.held &= ~actionBit[a];
    this.releasedLatch |= actionBit[a];
  }

  private addHolder(a: Action, source: string, t: number): void {
    let set = this.holders.get(a);
    if (!set) this.holders.set(a, (set = new Set()));
    if (set.has(source)) return; // key repeat
    set.add(source);
    if (set.size > 1) return; // already held by another source
    this.held |= actionBit[a];
    this.pressedLatch |= actionBit[a];
    this.lastPress.set(a, t);
  }

  private forceRelease(a: Action): void {
    this.holders.get(a)?.clear();
    if (!(this.held & actionBit[a])) return;
    this.held &= ~actionBit[a];
    this.releasedLatch |= actionBit[a];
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
    out.steer = this.analogSteer !== null && Math.abs(this.analogSteer) > 0 ? this.analogSteer : digital;
    this.pressedLatch = 0;
    this.releasedLatch = 0;
    return out;
  }

  /** Release everything (window blur / pause) so keys never stick. */
  clear(): void {
    this.releasedLatch |= this.held;
    this.held = 0;
    this.holders.clear();
    this.pressedLatch = 0;
    this.analogSteer = null;
  }
}
