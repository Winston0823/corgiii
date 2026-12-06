/** Per-tick telemetry ring buffer (sim tick timestamps, spec §13). */
export interface TelemetrySample {
  tick: number;
  x: number;
  y: number;
  z: number;
  speed: number;
  energy: number;
  pumpWork: number;
  pushWork: number;
  state: string;
  contacts: number;
  load: number;
}

export class Telemetry {
  private buf: TelemetrySample[] = [];
  constructor(private readonly capacity = 60 * 120) {}
  push(s: TelemetrySample): void {
    if (this.buf.length >= this.capacity) this.buf.shift();
    this.buf.push(s);
  }
  get samples(): readonly TelemetrySample[] {
    return this.buf;
  }
  clear(): void {
    this.buf = [];
  }
  toCSV(): string {
    const head = 'tick,x,y,z,speed,energy,pumpWork,pushWork,state,contacts,load';
    return [head, ...this.buf.map((s) => [s.tick, s.x, s.y, s.z, s.speed, s.energy, s.pumpWork, s.pushWork, s.state, s.contacts, s.load].join(','))].join('\n');
  }
}
