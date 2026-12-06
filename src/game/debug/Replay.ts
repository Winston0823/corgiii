import type { ActionFrame } from '../input/actions';

/** Seeded-input replay: one ActionFrame per simulation tick (spec §13). */
export interface ReplayData {
  version: 1;
  configRevision: string;
  spawnId: string;
  /** [held, pressed, released, steer] per tick. */
  frames: Array<[number, number, number, number]>;
}

export class ReplayRecorder {
  private frames: ReplayData['frames'] = [];
  recording = false;
  constructor(private spawnId: string, private configRevision: string) {}
  start(spawnId = this.spawnId): void {
    this.spawnId = spawnId;
    this.frames = [];
    this.recording = true;
  }
  push(f: ActionFrame): void {
    if (this.recording) this.frames.push([f.held, f.pressed, f.released, Math.round(f.steer * 1000) / 1000]);
  }
  stop(): ReplayData {
    this.recording = false;
    return { version: 1, configRevision: this.configRevision, spawnId: this.spawnId, frames: this.frames };
  }
}

export class ReplayPlayer {
  private i = 0;
  constructor(readonly data: ReplayData) {}
  get done(): boolean {
    return this.i >= this.data.frames.length;
  }
  next(out: ActionFrame): ActionFrame {
    const f = this.data.frames[this.i++] ?? [0, 0, 0, 0];
    out.held = f[0];
    out.pressed = f[1];
    out.released = f[2];
    out.steer = f[3];
    return out;
  }
}
