import type { Action } from './actions';

/** One right-stick sample with its timestamp (ms). +y = stick pulled down (Gamepad API). */
export interface StickSample {
  t: number;
  x: number;
  y: number;
}

export type GestureEvent = { type: 'press' | 'release'; action: Action };

export const defaultFlickOptions = { downZone: 0.7, upZone: -0.7, sideZone: 0.5, flickWindow: 220 };

/**
 * Optional right-stick flick gestures (spec §6), judged on timestamps so the result does
 * not depend on the browser's gamepad poll rate:
 *  - pull down: crouch (the pump crouch; its time also charges the pop);
 *  - fast flick up (within `flickWindow` ms of leaving the down zone): ollie;
 *    passing the left/right side on the way up adds a kickflip/heelflip at the pop;
 *  - slow return: just stands back up (a pump if you are on a transition).
 * Buttons stay the primary path; nothing here is required for any trick.
 */
export class FlickRecognizer {
  private phase: 'idle' | 'down' | 'rising' = 'idle';
  private leftDownAt = 0;
  private side = 0;

  constructor(private readonly o = defaultFlickOptions) {}

  feed(s: StickSample, out: GestureEvent[]): void {
    const o = this.o;
    if (this.phase === 'idle') {
      if (s.y > o.downZone) {
        this.phase = 'down';
        out.push({ type: 'press', action: 'pump' });
      }
      return;
    }
    if (this.phase === 'down') {
      if (s.y < o.downZone - 0.15) {
        this.phase = 'rising';
        this.leftDownAt = s.t;
        this.side = 0;
      }
      return;
    }
    // rising
    if (s.y > o.downZone) {
      this.phase = 'down';
      return;
    }
    if (Math.abs(s.x) > o.sideZone) this.side = Math.sign(s.x);
    const late = s.t - this.leftDownAt > o.flickWindow;
    if (s.y < o.upZone && !late) {
      const dir: Action | null = this.side < 0 ? 'left' : this.side > 0 ? 'right' : null;
      if (dir) out.push({ type: 'press', action: 'flip' }, { type: 'press', action: dir });
      out.push({ type: 'press', action: 'ollie' }, { type: 'release', action: 'ollie' }, { type: 'release', action: 'pump' });
      if (dir) out.push({ type: 'release', action: dir }, { type: 'release', action: 'flip' });
      this.phase = 'idle';
    } else if (late) {
      out.push({ type: 'release', action: 'pump' });
      this.phase = 'idle';
    }
  }
}
