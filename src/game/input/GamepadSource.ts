import type { Action } from './actions';
import type { InputState } from './InputState';
import { FlickRecognizer, type GestureEvent } from './Gestures';
import { gamepadConfig } from '../../config/controls';

/**
 * Polls the first standard-mapping gamepad once per render frame. Browser gamepad sampling
 * rates vary; nothing assumes high-frequency input (spec §6). Buttons map to one or more
 * actions; the left stick steers (analog) and doubles as digital directions so no core trick
 * needs analog input; the right stick drives the camera or optional flick gestures.
 */
export class GamepadSource {
  private prevButtons = new Map<number, boolean>();
  private digital = new Map<Action, boolean>();
  private readonly flicks = new FlickRecognizer();
  private readonly events: GestureEvent[] = [];
  /** Right-stick camera input this frame (-1..1), when in camera mode. */
  readonly look = { x: 0, y: 0 };
  connected = false;

  constructor(
    private readonly state: InputState,
    private readonly buttons: () => Record<number, Action[]>,
    private readonly rightStickMode: () => 'camera' | 'gestures',
    private readonly cfg = gamepadConfig,
  ) {}

  poll(now: number): void {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = Array.from(pads).find((p) => p && p.connected && p.mapping === 'standard') ?? null;
    this.look.x = this.look.y = 0;
    if (!pad) {
      if (this.connected) this.state.setAnalogSteer(null);
      this.connected = false;
      return;
    }
    this.connected = true;
    const st = this.state;
    for (const [idxStr, actions] of Object.entries(this.buttons())) {
      const idx = Number(idxStr);
      const down = !!pad.buttons[idx]?.pressed;
      const was = this.prevButtons.get(idx) ?? false;
      if (down !== was) {
        st.lastDevice = 'gamepad';
        for (const a of actions) down ? st.press(a, now, `pad${idx}`) : st.release(a, `pad${idx}`);
      }
      this.prevButtons.set(idx, down);
    }

    // Left stick: analog steer + digital directions (hysteresis).
    const dz = this.cfg.deadzone;
    const lx = pad.axes[0] ?? 0, ly = pad.axes[1] ?? 0;
    const shape = (v: number) => (Math.abs(v) < dz ? 0 : Math.sign(v) * Math.pow((Math.abs(v) - dz) / (1 - dz), this.cfg.steerExponent));
    const sx = shape(lx);
    st.setAnalogSteer(sx !== 0 ? sx : null);
    if (sx !== 0 || Math.abs(ly) > dz) st.lastDevice = 'gamepad';
    const modifier = st.isHeld('flip') || st.isHeld('manual');
    this.setDigital('left', lx < -this.cfg.digitalOn, lx > -this.cfg.digitalOff, now);
    this.setDigital('right', lx > this.cfg.digitalOn, lx < this.cfg.digitalOff, now);
    this.setDigital('push', modifier && ly < -this.cfg.digitalOn, !modifier || ly > -this.cfg.digitalOff, now);
    this.setDigital('brake', modifier && ly > this.cfg.digitalOn, !modifier || ly < this.cfg.digitalOff, now);

    // Right stick: camera or flick gestures.
    const rx = pad.axes[2] ?? 0, ry = pad.axes[3] ?? 0;
    if (this.rightStickMode() === 'camera') {
      this.look.x = shape(rx);
      this.look.y = shape(ry);
    } else {
      this.events.length = 0;
      this.flicks.feed({ t: now, x: rx, y: ry }, this.events);
      for (const e of this.events) e.type === 'press' ? st.press(e.action, now, 'gesture') : st.release(e.action, 'gesture');
    }
  }

  private setDigital(a: Action, on: boolean, off: boolean, now: number): void {
    const was = this.digital.get(a) ?? false;
    if (!was && on) {
      this.digital.set(a, true);
      this.state.press(a, now, 'stick');
    } else if (was && off) {
      this.digital.set(a, false);
      this.state.release(a, 'stick');
    }
  }
}
