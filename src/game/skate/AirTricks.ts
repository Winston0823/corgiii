import { residual, RAD2DEG } from './rotation';

const TAU = Math.PI * 2;

/**
 * Air rotation bookkeeping (spec §5.5). Rider spin is applied to the board/rider frame by
 * the motor; deck flips (roll about the long axis) and shove-its (deck yaw) are an offset
 * of the deck relative to the rider. All angles accumulate incrementally and signed, so
 * there are no Euler wrap errors and partial/cancelled rotations are measurable.
 */
export class AirTricks {
  spinRate = 0;
  /** Signed rider yaw accumulated this air (rad, + = left/counter-clockwise from above). */
  yaw = 0;
  /** Deck roll (rad, + = kickflip direction) and its target. */
  roll = 0;
  rollTarget = 0;
  /** Deck yaw relative to the rider (rad) and its target (shove-its). */
  deckYaw = 0;
  deckYawTarget = 0;
  popped = false;
  airTime = 0;
  /** Decided once when Q/E is released: does the settle assist apply to this spin? */
  private settleEligible: boolean | null = null;

  reset(): void {
    this.spinRate = this.yaw = this.roll = this.rollTarget = this.deckYaw = this.deckYawTarget = 0;
    this.popped = false;
    this.airTime = 0;
    this.settleEligible = null;
  }

  /** Begin an air (keeps nothing from the previous one). */
  start(popped: boolean): void {
    const rate = this.spinRate;
    this.reset();
    this.popped = popped;
    this.spinRate = rate;
  }

  /** Queue a flip: dir +1 kickflip, -1 heelflip. At most a double queued ahead. */
  flip(dir: 1 | -1): void {
    if (Math.abs(this.rollTarget - this.roll) < 2 * TAU) this.rollTarget += dir * TAU;
  }

  /** Queue a shove-it: dir +1 / -1 (180 deck yaw). */
  shove(dir: 1 | -1): void {
    if (Math.abs(this.deckYawTarget - this.deckYaw) < TAU) this.deckYawTarget += dir * Math.PI;
  }

  /**
   * Advance one tick. spinInput: -1..1 (Q = +1). Returns the rider yaw delta to apply.
   */
  update(dt: number, spinInput: number, cfg: { spinAccel: number; maxSpinRate: number; spinDamping: number; flipRate: number; shoveRate: number; spinSettleGain: number; spinSettleMaxDeg: number }, settleAssist = 1): number {
    this.airTime += dt;
    if (spinInput !== 0) {
      this.settleEligible = null;
      this.spinRate += spinInput * cfg.spinAccel * dt;
      this.spinRate = Math.max(-cfg.maxSpinRate, Math.min(cfg.maxSpinRate, this.spinRate));
    } else if (Math.abs(this.spinRate) > 1e-3) {
      // Released: the spin settles onto the next 180 in its direction (bounded landing assist,
      // spec §5.6). Without assist it just decays.
      const dir = Math.sign(this.spinRate);
      const target = dir * Math.ceil((Math.abs(this.yaw) - 1e-3) / Math.PI) * Math.PI;
      const remaining = Math.abs(target - this.yaw);
      const settle = Math.max(1.2, cfg.spinSettleGain * remaining);
      const damped = Math.abs(this.spinRate) * Math.exp(-cfg.spinDamping * dt);
      const assisted = Math.min(Math.abs(this.spinRate), settle);
      // Bounded: only if, at release, the spin was within spinSettleMaxDeg of the next 180.
      this.settleEligible ??= remaining <= (cfg.spinSettleMaxDeg * Math.PI) / 180;
      if (!this.settleEligible) settleAssist = 0;
      const rate = settleAssist * assisted + (1 - settleAssist) * damped;
      if (settleAssist > 0 && remaining < rate * dt) {
        this.yaw = target;
        this.spinRate = 0;
        return dir * remaining;
      }
      this.spinRate = dir * rate;
    }
    const dyaw = this.spinRate * dt;
    this.yaw += dyaw;
    this.roll = approach(this.roll, this.rollTarget, cfg.flipRate * dt);
    this.deckYaw = approach(this.deckYaw, this.deckYawTarget, cfg.shoveRate * dt);
    return dyaw;
  }

  get rollResidual(): number {
    return residual(this.roll, TAU);
  }
  get deckYawResidual(): number {
    return residual(this.deckYaw, Math.PI);
  }

  /** Name of what was completed in this air, or '' (only call on a non-bail landing). */
  trickName(): string {
    const parts: string[] = [];
    const spinDeg = Math.abs(this.yaw) * RAD2DEG;
    const spin = spinDeg >= 140 ? Math.round(spinDeg / 180) * 180 : 0;
    if (spin) parts.push(String(spin));
    const flips = Math.round(this.roll / TAU);
    const shoves = Math.round(this.deckYaw / Math.PI);
    if (shoves !== 0) parts.push(Math.abs(shoves) >= 2 ? '360 shove-it' : 'pop shove-it');
    if (flips !== 0) parts.push(`${Math.abs(flips) >= 2 ? 'double ' : ''}${flips > 0 ? 'kickflip' : 'heelflip'}`);
    if (!parts.length && this.popped && this.airTime > 0.2) parts.push('ollie');
    return parts.join(' ');
  }

  get completedFlips(): number {
    return Math.round(this.roll / TAU);
  }
}

function approach(v: number, target: number, step: number): number {
  const d = target - v;
  return Math.abs(d) <= step ? target : v + Math.sign(d) * step;
}
