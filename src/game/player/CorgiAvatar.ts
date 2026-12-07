import {
  type AnimationAction, AnimationClip, AnimationMixer, Bone, Euler, Group, LoopOnce, LoopRepeat, type Material,
  Mesh, type Object3D, Quaternion, Vector3,
} from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { physicsConfig as cfg } from '../../config/physics';
import { createPainterlyMaterial, painterlyPresets, type PainterlyOptions } from '../render/painterly/PainterlyMaterial';
import { MeshStandardMaterial } from 'three';

export type Look = 'painterly' | 'graybox';

/** Per-frame inputs from the interpolated simulation snapshot (visual only). */
export interface AvatarFrame {
  pos: Vector3;
  rider: Quaternion;
  /** Deck offset relative to the rider (flip roll, shove-it yaw, manual pitch). */
  deckLocal: Quaternion;
  velocity: Vector3;
  rolled: number;
  steer: number;
  crouch: number;
  ollieCharge: number;
  state: string;
  speed: number;
  spinRate: number;
  flipping: boolean;
  wobble: number;
  dt: number;
}

/** Material by name for the corgi/board exports (after the hero concept palette). */
const named: Record<string, PainterlyOptions> = {
  goggle_frame: { color: '#b07a4c', brush: 0.4, rim: 0.8, spec: 0.6, brushSpace: 'uv' },
  goggle_lens: { color: '#c0aef5', brush: 0.1, rim: 1.2, spec: 1.0, brushSpace: 'uv' },
  goggle_strap: { color: '#7a4c32', brush: 0.5, rim: 0.5, brushSpace: 'uv' },
  scarf: { color: '#a99cec', brush: 0.6, rim: 1.0, brushSpace: 'uv' },
  satchel: { color: '#86563a', brush: 0.7, rim: 0.6, brushSpace: 'uv' },
  tongue: { color: '#f07f9b', brush: 0.2, rim: 0.8, spec: 0.5, brushSpace: 'uv' },
  eyelid: { color: '#dd9548', brush: 0.4, rim: 1.0, brushSpace: 'uv' },
  metal: { ...painterlyPresets.metal, brushSpace: 'uv' },
  wheel: { color: '#f6d365', brush: 0.3, rim: 0.7, brushSpace: 'uv' },
  bearing: { color: '#4a4a58', brush: 0.2, rim: 0.4, spec: 0.6, brushSpace: 'uv' },
};

function materialFor(src: Material, look: Look): Material {
  const name = src.name ?? '';
  const map = (src as MeshStandardMaterial).map ?? null;
  const o: PainterlyOptions = map
    ? { color: '#ffffff', map, brush: name === 'deck' ? 0.35 : 0.5, rim: name === 'deck' ? 0.6 : 1.3, brushSpace: 'uv' }
    : named[name] ?? { color: '#' + ((src as MeshStandardMaterial).color?.getHexString?.() ?? 'cccccc'), brushSpace: 'uv' };
  if (look === 'painterly') return createPainterlyMaterial(o);
  return new MeshStandardMaterial({ color: o.color, map: o.map ?? null, roughness: 0.8, metalness: name === 'metal' ? 0.6 : 0 });
}

/** Damped spring for secondary motion (ears, tail, scarf). */
class Spring {
  x = 0;
  v = 0;
  constructor(private k: number, private c: number) {}
  step(target: number, dt: number): number {
    this.v += (this.k * (target - this.x) - this.c * this.v) * dt;
    this.x += this.v * dt;
    return this.x;
  }
}

const BODY_CLIPS = ['idle', 'crouch', 'carve_L', 'carve_R', 'ollie_prep', 'ollie_air', 'flip_tuck', 'spin_lean', 'grind', 'manual', 'wobble', 'tumble', 'recovery'] as const;
const ONE_SHOTS = ['push', 'land', 'celebrate'] as const;
type BodyClip = (typeof BODY_CLIPS)[number];
type OneShot = (typeof ONE_SHOTS)[number];

/**
 * The Blender corgi + board (P5). In-place clips are blended from simulation state (no root
 * motion: physics owns the trajectory, spec §7); one-shots fire on events; blink, pant and
 * ear/tail/scarf springs are procedural on top. The deck flips independently of the rider.
 */
export class CorgiAvatar {
  readonly root = new Group();
  /** Debug: procedural secondary motion on/off. */
  springsEnabled = true;
  /** Debug: pant/tongue sway on/off. */
  pantEnabled = true;
  private readonly deckSpace = new Group();
  private readonly boardPivot = new Group();
  private readonly corgi: Object3D;
  private readonly board: Object3D;
  private readonly mixer: AnimationMixer;
  private readonly body = new Map<BodyClip, AnimationAction>();
  private readonly shots = new Map<OneShot, AnimationAction>();
  private readonly weights = new Map<BodyClip, number>();
  private readonly wheels: Object3D[] = [];
  private readonly trucks: Object3D[] = [];
  private readonly bones = new Map<string, Bone>();
  private readonly springs = { earPitch: new Spring(90, 9), earRoll: new Spring(90, 9), tail: new Spring(60, 6), scarf: new Spring(40, 5) };
  private wheelAngle = 0;
  private time = 0;
  private nextBlink = 2.5;
  private blinkT = -1;
  private wink = 0;
  private lastCelebrate = -10;
  private readonly prevVel = new Vector3();
  private readonly acc = new Vector3();
  private readonly q = new Quaternion();
  private readonly e = new Euler();

  constructor(corgi: GLTF, board: GLTF, look: Look) {
    this.corgi = corgi.scene;
    this.board = board.scene;
    for (const s of [this.corgi, this.board]) {
      s.traverse((o) => {
        if (!(o as Mesh).isMesh) return;
        const m = o as Mesh;
        m.material = Array.isArray(m.material) ? m.material.map((x) => materialFor(x, look)) : materialFor(m.material, look);
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false; // skinned bounds do not follow animation
      });
    }
    this.corgi.traverse((o) => {
      if ((o as Bone).isBone) this.bones.set(o.name, o as Bone);
    });
    for (const n of ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR']) {
      const w = this.board.getObjectByName(n);
      if (w) this.wheels.push(w);
    }
    for (const n of ['truck_F', 'truck_R']) {
      const t = this.board.getObjectByName(n);
      if (t) this.trucks.push(t);
    }
    // Deck space: the deck top in rider space (COM is rideHeight above the ground).
    this.deckSpace.position.y = cfg.deckHeight - cfg.rideHeight;
    this.boardPivot.add(this.board);
    this.deckSpace.add(this.boardPivot, this.corgi);
    this.root.add(this.deckSpace);

    this.mixer = new AnimationMixer(this.corgi);
    const byName = new Map(corgi.animations.map((c) => [c.name, c]));
    // Eyelids are procedural (blink/wink), so strip their tracks from every clip.
    const clean = (c: AnimationClip) => new AnimationClip(c.name, c.duration, c.tracks.filter((t) => !t.name.startsWith('eyelid_')));
    for (const n of BODY_CLIPS) {
      const clip = byName.get(n);
      if (!clip) continue;
      const a = this.mixer.clipAction(clean(clip));
      a.setLoop(LoopRepeat, Infinity).play();
      a.setEffectiveWeight(n === 'idle' ? 1 : 0);
      this.body.set(n, a);
      this.weights.set(n, n === 'idle' ? 1 : 0);
    }
    for (const n of ONE_SHOTS) {
      const clip = byName.get(n);
      if (!clip) continue;
      const a = this.mixer.clipAction(clean(clip));
      a.setLoop(LoopOnce, 1);
      a.clampWhenFinished = false;
      this.shots.set(n, a);
    }
  }

  /** Event hooks (from the simulation event bus). */
  push(): void {
    this.fire('push');
  }
  land(quality: string): void {
    if (quality !== 'bail') this.fire('land');
  }
  trick(force = false): void {
    if (force || this.time - this.lastCelebrate > 4) {
      this.lastCelebrate = this.time;
      this.fire('celebrate');
      this.wink = 1.1;
    }
  }
  pop(): void {
    /* ollie_air blends in from state; nothing extra */
  }

  private fire(n: OneShot): void {
    const a = this.shots.get(n);
    if (!a) return;
    a.reset().play();
  }

  update(f: AvatarFrame): void {
    const dt = Math.max(1e-4, Math.min(0.1, f.dt));
    this.time += dt;
    this.root.position.copy(f.pos);
    this.root.quaternion.copy(f.rider);

    // Board: deck offset; manuals pivot about the grounded truck (not the deck centre).
    this.boardPivot.quaternion.copy(f.deckLocal);
    if (f.state === 'Manual') {
      const tail = new Vector3(0, -cfg.deckHeight, (this.manualNose(f) ? 1 : -1) * cfg.wheelbase / 2);
      this.boardPivot.position.copy(tail).sub(tail.clone().applyQuaternion(f.deckLocal));
    } else this.boardPivot.position.set(0, 0, 0);
    if (f.state !== 'Grinding') this.wheelAngle += f.rolled / cfg.wheelRadius;
    for (const w of this.wheels) w.rotation.x = this.wheelAngle;
    for (const t of this.trucks) t.rotation.z = -f.steer * 0.12;

    // Body clip targets from state.
    const t = new Map<BodyClip, number>();
    const air = f.state === 'Airborne';
    if (f.state === 'Bail') t.set('tumble', 1);
    else if (f.state === 'Recovery') t.set('recovery', 1);
    else if (f.state === 'Grinding') t.set('grind', 1);
    else if (f.state === 'Manual') t.set('manual', 1);
    else if (air) {
      if (f.flipping) t.set('flip_tuck', 1);
      else if (Math.abs(f.spinRate) > 2) {
        t.set('spin_lean', 0.6);
        t.set('ollie_air', 0.4);
      } else t.set('ollie_air', 1);
    } else {
      const moving = Math.min(1, f.speed / 1.5);
      if (f.steer > 0) t.set('carve_R', f.steer * 0.85 * moving);
      if (f.steer < 0) t.set('carve_L', -f.steer * 0.85 * moving);
      if (f.ollieCharge > 0) t.set('ollie_prep', Math.min(1, 0.4 + f.ollieCharge / 0.25));
      else if (f.crouch > 0) t.set('crouch', f.crouch);
      if (f.wobble > 0) t.set('wobble', Math.min(1, f.wobble * 3));
    }
    let sum = 0;
    for (const n of BODY_CLIPS) if (n !== 'idle') sum += t.get(n) ?? 0;
    if (sum > 1) for (const [k, v] of t) t.set(k, v / sum);
    t.set('idle', Math.max(0, 1 - Math.min(1, sum)));
    const k = 1 - Math.exp(-dt / 0.09);
    for (const n of BODY_CLIPS) {
      const w = (this.weights.get(n) ?? 0) + ((t.get(n) ?? 0) - (this.weights.get(n) ?? 0)) * k;
      this.weights.set(n, w);
      this.body.get(n)?.setEffectiveWeight(w);
    }
    // One-shots: smooth envelope over their duration, layered over the base pose.
    for (const a of this.shots.values()) {
      if (!a.isRunning()) {
        a.setEffectiveWeight(0);
        continue;
      }
      const d = a.getClip().duration;
      const p = Math.min(1, a.time / d);
      a.setEffectiveWeight(Math.sin(Math.PI * p) ** 0.6 * (air ? 0.3 : 1));
    }
    // three's PropertyMixer only writes a bone when its animated value changes, so bones with
    // constant tracks are NOT reset each frame. Restore procedural bones to their last animated
    // pose first, then cache the mixer result, then layer procedural motion on top; otherwise
    // the procedural rotations accumulate (the tongue swung 18 cm around the head).
    for (const [b, q] of this.animQ) b.quaternion.copy(q);
    for (const [b, sc] of this.animS) b.scale.copy(sc);
    this.mixer.update(dt);
    for (const b of this.procedural) {
      if (!this.animQ.has(b)) this.animQ.set(b, new Quaternion());
      if (!this.animS.has(b)) this.animS.set(b, new Vector3());
      this.animQ.get(b)!.copy(b.quaternion);
      this.animS.get(b)!.copy(b.scale);
    }
    this.secondary(f, dt);
  }

  private manualNose(f: AvatarFrame): boolean {
    // deckLocal pitch sign: nose manual lifts the tail (positive rotation about X).
    this.e.setFromQuaternion(f.deckLocal);
    return this.e.x > 0;
  }

  /** Procedural layer after the mixer: springs, blink/wink, pant. All rotations are
   * specified about RIDER-space axes (lateral X, up Y, forward Z) and converted per bone, so
   * they do not depend on how bone rolls came through the glTF export. */
  private secondary(f: AvatarFrame, dt: number): void {
    this.acc.copy(f.velocity).sub(this.prevVel).multiplyScalar(1 / dt);
    this.prevVel.copy(f.velocity);
    this.acc.applyQuaternion(this.q.copy(f.rider).invert());
    const clampA = (x: number) => Math.max(-30, Math.min(30, x));
    const ax = clampA(this.acc.x), ay = clampA(this.acc.y), az = clampA(this.acc.z);
    this.corgi.updateMatrixWorld(true);
    if (this.springsEnabled) {
      const sp = this.springs;
      const speed = Math.min(f.speed, 12);
      // Ears: wind and braking push them back (-X rotation = tips backward), lateral g tilts.
      const earBack = sp.earPitch.step(Math.min(0.5, speed * 0.025 + az * 0.012 - ay * 0.006), dt);
      const earTilt = sp.earRoll.step(ax * 0.012, dt);
      for (const e of ['ear_L', 'ear_R']) {
        this.rotRider(e, this.axX, -earBack);
        this.rotRider(e, this.axZ, earTilt);
      }
      // Tail: wag (happy when slow), sway against lateral acceleration.
      const wag = sp.tail.step(-ax * 0.02 + Math.sin(this.time * 9) * (f.speed < 1 ? 0.3 : 0.08), dt);
      this.rotRider('tail_2', this.axY, wag);
      // Scarf tail: lifted and streaming back with speed (+X rotation lifts a backward ribbon).
      const lift = sp.scarf.step(Math.min(0.7, speed * 0.06 + ay * 0.01 - az * 0.01), dt);
      for (const [b, k] of [['scarf_1', 0.4], ['scarf_2', 0.7], ['scarf_3', 1.0]] as const) this.rotRider(b, this.axX, lift * k);
    }
    // Blink every few seconds (eyes squeezed while tumbling), wink for celebrations.
    if (this.time > this.nextBlink && this.blinkT < 0) this.blinkT = 0;
    let lid = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      lid = Math.max(0, Math.sin((this.blinkT / 0.16) * Math.PI));
      if (this.blinkT > 0.16) {
        this.blinkT = -1;
        this.nextBlink = this.time + 2.2 + (((Math.sin(this.time * 12.9898) * 43758.5453) % 1) + 1) % 1 * 3;
      }
    }
    if (f.state === 'Bail') lid = 1;
    this.wink = Math.max(0, this.wink - dt);
    this.lid('eyelid_L', lid);
    this.lid('eyelid_R', Math.max(lid, this.wink > 0 ? Math.min(1, this.wink * 4) : 0));
    // Pant when slow: jaw opens a touch (+X opens: forward-pointing jaw swings down) and the
    // tongue sways side to side about the rider's forward axis. No scaling.
    const pant = this.pantEnabled && f.speed < 2 && f.state !== 'Bail' ? Math.sin(this.time * 12) * 0.5 + 0.5 : 0;
    if (!this.pantEnabled) return;
    this.rotRider('jaw', this.axX, 0.06 * pant);
    this.rotRider('tongue', this.axZ, Math.sin(this.time * 6) * 0.06 * (0.3 + pant));
  }

  private readonly animQ = new Map<Bone, Quaternion>();
  private readonly animS = new Map<Bone, Vector3>();
  private get procedural(): Bone[] {
    if (!this._procedural) {
      this._procedural = ['ear_L', 'ear_R', 'tail_2', 'scarf_1', 'scarf_2', 'scarf_3', 'jaw', 'tongue', 'eyelid_L', 'eyelid_R']
        .map((n) => this.bones.get(n))
        .filter((b): b is Bone => !!b);
    }
    return this._procedural;
  }
  private _procedural: Bone[] | null = null;
  private readonly axX = new Vector3(1, 0, 0);
  private readonly axY = new Vector3(0, 1, 0);
  private readonly axZ = new Vector3(0, 0, 1);
  private readonly qw = new Quaternion();
  private readonly qp = new Quaternion();
  private readonly qr = new Quaternion();
  private readonly axisW = new Vector3();

  /** Rotate a bone by `angle` about an axis given in rider space, pivoting at the bone. */
  private rotRider(name: string, axisRider: Vector3, angle: number): void {
    const b = this.bones.get(name);
    if (!b || !b.parent || angle === 0) return;
    this.axisW.copy(axisRider).applyQuaternion(this.root.quaternion);
    b.parent.getWorldQuaternion(this.qp);
    this.qw.copy(this.qp).multiply(b.quaternion);
    this.qr.setFromAxisAngle(this.axisW, angle);
    b.quaternion.copy(this.qp.invert().multiply(this.qr).multiply(this.qw));
    b.updateMatrixWorld(true);
  }

  private lid(name: string, closed: number): void {
    const b = this.bones.get(name);
    if (b) b.scale.setScalar(0.05 + 0.95 * closed);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
    });
  }
}
