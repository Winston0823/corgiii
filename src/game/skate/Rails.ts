import { Vector3 } from 'three';

export interface RailData {
  id: string;
  kind: 'rail' | 'ledge';
  /** Round-rail radius (0 for a ledge edge); points are the rail centre line. */
  radius: number;
  surface: string;
  points: [number, number, number][];
}

/** A rail as an arc-length parametrised polyline of its *top* line (spec §5.7). */
export class Rail {
  readonly top: Vector3[];
  readonly cum: number[];
  readonly length: number;
  readonly min = new Vector3(Infinity, Infinity, Infinity);
  readonly max = new Vector3(-Infinity, -Infinity, -Infinity);

  constructor(readonly data: RailData) {
    this.top = data.points.map(([x, y, z]) => new Vector3(x, y + data.radius, z));
    this.cum = [0];
    for (let i = 1; i < this.top.length; i++) this.cum.push(this.cum[i - 1] + this.top[i].distanceTo(this.top[i - 1]));
    this.length = this.cum[this.cum.length - 1];
    for (const p of this.top) {
      this.min.min(p);
      this.max.max(p);
    }
  }

  get id(): string {
    return this.data.id;
  }

  private segAt(s: number): number {
    let lo = 0, hi = this.cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cum[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Point on the top line at arc length s (clamped). */
  pointAt(s: number, out: Vector3): Vector3 {
    s = Math.max(0, Math.min(this.length, s));
    const i = this.segAt(s);
    const len = this.cum[i + 1] - this.cum[i];
    const t = len > 0 ? (s - this.cum[i]) / len : 0;
    return out.lerpVectors(this.top[i], this.top[i + 1], t);
  }

  /** Unit tangent (direction of increasing s), blended across vertices for smooth curves. */
  tangentAt(s: number, out: Vector3): Vector3 {
    s = Math.max(0, Math.min(this.length, s));
    const i = this.segAt(s);
    out.subVectors(this.top[i + 1], this.top[i]).normalize();
    const len = this.cum[i + 1] - this.cum[i];
    const t = len > 0 ? (s - this.cum[i]) / len : 0;
    if (t > 0.5 && i + 2 < this.top.length) {
      const next = new Vector3().subVectors(this.top[i + 2], this.top[i + 1]).normalize();
      out.lerp(next, t - 0.5).normalize();
    } else if (t < 0.5 && i > 0) {
      const prev = new Vector3().subVectors(this.top[i], this.top[i - 1]).normalize();
      out.lerp(prev, 0.5 - t).normalize();
    }
    return out;
  }

  /** Closest point on the top line to p: arc length and distance. */
  closest(p: Vector3, out: Vector3): { s: number; dist: number } {
    let best = Infinity, bestS = 0;
    const d = new Vector3(), q = new Vector3();
    for (let i = 0; i < this.top.length - 1; i++) {
      const a = this.top[i], b = this.top[i + 1];
      d.subVectors(b, a);
      const l2 = d.lengthSq();
      const t = l2 > 0 ? Math.max(0, Math.min(1, q.subVectors(p, a).dot(d) / l2)) : 0;
      q.copy(a).addScaledVector(d, t);
      const dist = q.distanceToSquared(p);
      if (dist < best) {
        best = dist;
        bestS = this.cum[i] + t * Math.sqrt(l2);
        out.copy(q);
      }
    }
    return { s: bestS, dist: Math.sqrt(best) };
  }
}

export interface GrindCandidate {
  rail: Rail;
  s: number;
  dist: number;
  grind: '5050' | 'boardslide';
  /** +1 if travelling toward increasing s. */
  dir: 1 | -1;
  /** Signed rail speed (m/s along increasing s). */
  speed: number;
  score: number;
}

/**
 * Candidate search and scoring (spec §5.7): distance from the truck contact point to the
 * rail top, approach from above, speed along the rail, and board heading vs tangent (50-50
 * aligned, boardslide crosswise). Line-of-sight is checked by the motor (needs the world).
 */
export class RailSystem {
  readonly rails: Rail[];
  private readonly tmp = new Vector3();
  private readonly tan = new Vector3();

  constructor(data: RailData[]) {
    this.rails = data.map((d) => new Rail(d));
  }

  find(contact: Vector3, vel: Vector3, boardFwd: Vector3, opts: { capture: number; headingTolDeg: number; minSpeed: number; ignore?: (id: string) => boolean }): GrindCandidate | null {
    let best: GrindCandidate | null = null;
    const tol = Math.cos(opts.headingTolDeg * Math.PI / 180);
    const crossTol = Math.sin(opts.headingTolDeg * Math.PI / 180);
    for (const rail of this.rails) {
      if (opts.ignore?.(rail.id)) continue;
      const m = opts.capture + 0.05;
      if (contact.x < rail.min.x - m || contact.x > rail.max.x + m || contact.y < rail.min.y - m || contact.y > rail.max.y + 0.6 || contact.z < rail.min.z - m || contact.z > rail.max.z + m) continue;
      const { s, dist } = rail.closest(contact, this.tmp);
      if (dist > opts.capture) continue;
      if (s < 0.05 || s > rail.length - 0.05) continue; // not off the very end
      if (contact.y < this.tmp.y - 0.06) continue; // from above only (never up through a rail)
      if (vel.y > 0.8) continue; // rising away
      const t = rail.tangentAt(s, this.tan);
      const speed = vel.dot(t);
      if (Math.abs(speed) < opts.minSpeed) continue;
      const fh = this.tmp.set(boardFwd.x, 0, boardFwd.z).normalize();
      const th = new Vector3(t.x, 0, t.z).normalize();
      const c = Math.abs(fh.dot(th));
      const grind = c >= tol ? '5050' : c <= crossTol ? 'boardslide' : null;
      if (!grind) continue;
      const score = dist / opts.capture + (grind === '5050' ? 1 - c : c);
      if (!best || score < best.score) best = { rail, s, dist, grind, dir: speed >= 0 ? 1 : -1, speed, score };
    }
    return best;
  }
}
