import type { Action } from './actions';
import type { InputState } from './InputState';

/**
 * Polls the standard-mapping gamepad once per render frame. Browser gamepad
 * sampling rates vary; we never assume high-frequency hardware input (spec §6).
 */
export class GamepadSource {
  private prev = new Map<number, boolean>();
  constructor(
    private readonly state: InputState,
    private readonly buttons: Record<number, Action>,
    private readonly cfg: { deadzone: number; steerExponent: number },
  ) {}

  poll(now: number): void {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = Array.from(pads).find((p) => p && p.connected && p.mapping === 'standard') ?? null;
    if (!pad) {
      this.state.setAnalogSteer(null);
      return;
    }
    for (const [idxStr, action] of Object.entries(this.buttons)) {
      const idx = Number(idxStr);
      const down = !!pad.buttons[idx]?.pressed;
      const was = this.prev.get(idx) ?? false;
      if (down && !was) {
        this.state.lastDevice = 'gamepad';
        this.state.press(action, now);
      } else if (!down && was) this.state.release(action);
      this.prev.set(idx, down);
    }
    const x = pad.axes[0] ?? 0;
    const mag = Math.abs(x);
    if (mag < this.cfg.deadzone) {
      this.state.setAnalogSteer(null);
    } else {
      this.state.lastDevice = 'gamepad';
      const n = (mag - this.cfg.deadzone) / (1 - this.cfg.deadzone);
      this.state.setAnalogSteer(Math.sign(x) * Math.pow(n, this.cfg.steerExponent));
    }
  }
}
