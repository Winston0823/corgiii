/**
 * Fixed-step accumulator (spec §4): fixed simulation step, capped catch-up,
 * capped frame delta, and pause/resume that never accumulates hidden time.
 */
export interface FixedClockOptions {
  hz: number;
  maxStepsPerFrame: number;
  maxFrameDelta: number;
}

export class FixedClock {
  readonly step: number;
  private acc = 0;
  private paused = false;
  /** Total simulation ticks executed. */
  tick = 0;
  /** Ticks dropped because the per-frame cap was hit (diagnostic). */
  droppedTime = 0;

  constructor(private readonly opts: FixedClockOptions) {
    this.step = 1 / opts.hz;
  }

  /** Feed a real frame delta (seconds). Returns the number of fixed steps to run now. */
  advance(frameDelta: number): number {
    if (this.paused || !(frameDelta > 0)) return 0;
    this.acc += Math.min(frameDelta, this.opts.maxFrameDelta);
    let steps = 0;
    const eps = 1e-9;
    while (this.acc + eps >= this.step && steps < this.opts.maxStepsPerFrame) {
      this.acc -= this.step;
      steps++;
    }
    if (this.acc + eps >= this.step) {
      // Spiral-of-death guard: drop excess whole steps, keep the fractional part.
      const extra = Math.floor((this.acc + eps) / this.step);
      this.droppedTime += extra * this.step;
      this.acc -= extra * this.step;
    }
    if (this.acc < 0) this.acc = 0;
    this.tick += steps;
    return steps;
  }

  /** Interpolation factor between previous and current simulation state. */
  get alpha(): number {
    return Math.min(1, Math.max(0, this.acc / this.step));
  }

  get isPaused(): boolean {
    return this.paused;
  }

  pause(): void {
    this.paused = true;
  }

  /** Resume without accumulating the paused interval. */
  resume(): void {
    this.paused = false;
    this.acc = 0;
  }
}
