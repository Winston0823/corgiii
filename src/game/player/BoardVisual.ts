import {
  BoxGeometry, CapsuleGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, Quaternion,
  SphereGeometry, Vector3, ConeGeometry, Euler,
} from 'three';
import { physicsConfig as cfg } from '../../config/physics';
import { createPainterlyMaterial, painterlyPresets, type PainterlyPreset } from '../render/painterly/PainterlyMaterial';
import type { Material } from 'three';

/** Material factory: painterly presets, or plain standard materials for the graybox look. */
export type MaterialFactory = (preset: PainterlyPreset, color?: string) => Material;
export const painterlyFactory: MaterialFactory = (preset, color) =>
  createPainterlyMaterial({ ...painterlyPresets[preset], ...(color ? { color } : {}), brushSpace: 'uv' });
export const standardFactory: MaterialFactory = (preset, color) =>
  new MeshStandardMaterial({ color: color ?? painterlyPresets[preset].color, roughness: preset === 'metal' ? 0.35 : 0.8, metalness: preset === 'metal' ? 0.6 : 0 });

/**
 * Graybox stand-in for the corgi + board (P1 physics validation only; spec §0 forbids
 * primitives in the finished game; the real Blender corgi arrives in P5). Board has an
 * independent transform; wheel spin derives from distance / wheel radius.
 */
export class BoardVisual {
  readonly root = new Group();
  private readonly board = new Group();
  private readonly rider = new Group();
  private readonly wheels: Mesh[] = [];
  private wheelAngle = 0;
  private crouch = 0;
  private popPitch = 0;
  private tumble = 0;
  private readonly tmpQ = new Quaternion();
  private readonly tmpE = new Euler();

  constructor(mat: MaterialFactory = standardFactory) {
    const deckMat = mat('paintedPink', '#e46b9a');
    const gripMat = mat('paintedConcrete', '#3a3340');
    const truckMat = mat('metal');
    const wheelMat = mat('paintedPink', '#f6d365');
    const deck = new Mesh(new BoxGeometry(cfg.boardWidth, 0.018, cfg.boardLength), deckMat);
    const grip = new Mesh(new BoxGeometry(cfg.boardWidth * 0.96, 0.004, cfg.boardLength * 0.94), gripMat);
    grip.position.y = 0.011;
    deck.castShadow = true;
    this.board.add(deck, grip);
    const deckY = cfg.deckHeight - cfg.rideHeight;
    this.board.position.y = deckY;
    for (const z of [cfg.wheelbase / 2, -cfg.wheelbase / 2]) {
      const truck = new Mesh(new BoxGeometry(cfg.trackWidth + 0.02, 0.03, 0.04), truckMat);
      truck.position.set(0, -0.035, z);
      this.board.add(truck);
      for (const x of [cfg.trackWidth / 2, -cfg.trackWidth / 2]) {
        const w = new Mesh(new CylinderGeometry(cfg.wheelRadius, cfg.wheelRadius, 0.035, 16), wheelMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(x, -(cfg.deckHeight - cfg.wheelRadius) + 0.0, z);
        w.castShadow = true;
        this.wheels.push(w);
        this.board.add(w);
      }
    }
    this.root.add(this.board);

    // Placeholder corgi: long low body, white chest, big ears. Four short legs on the deck.
    const fur = mat('fur', '#e0a15c');
    const cream = mat('furCream');
    const dark = mat('furCream', '#30313a');
    const body = new Mesh(new CapsuleGeometry(0.11, 0.3, 6, 12), fur);
    body.rotation.x = Math.PI / 2;
    body.position.set(0, 0.17, -0.02);
    const belly = new Mesh(new CapsuleGeometry(0.095, 0.24, 6, 12), cream);
    belly.rotation.x = Math.PI / 2;
    belly.position.set(0, 0.13, 0.02);
    const head = new Mesh(new SphereGeometry(0.105, 16, 12), fur);
    head.position.set(0, 0.32, 0.22);
    const snout = new Mesh(new SphereGeometry(0.06, 12, 10), cream);
    snout.position.set(0, 0.29, 0.31);
    const nose = new Mesh(new SphereGeometry(0.018, 8, 8), dark);
    nose.position.set(0, 0.305, 0.365);
    const earGeo = new ConeGeometry(0.05, 0.12, 10);
    const earL = new Mesh(earGeo, fur);
    earL.position.set(0.06, 0.42, 0.2);
    earL.rotation.z = -0.35;
    const earR = new Mesh(earGeo, fur);
    earR.position.set(-0.06, 0.42, 0.2);
    earR.rotation.z = 0.35;
    const legGeo = new CapsuleGeometry(0.03, 0.06, 4, 8);
    for (const [x, z] of [[0.06, 0.17], [-0.06, 0.17], [0.06, -0.17], [-0.06, -0.17]]) {
      const leg = new Mesh(legGeo, cream);
      leg.position.set(x, 0.06, z);
      this.rider.add(leg);
    }
    for (const m of [body, belly, head, snout, earL, earR]) m.castShadow = true;
    this.rider.add(body, belly, head, snout, nose, earL, earR);
    this.rider.position.y = deckY + 0.01;
    this.root.add(this.rider);
  }

  /** Board pops nose-up then levels under the paws (visual only; spec §5.5). */
  pop(): void {
    this.popPitch = 1;
  }

  /**
   * Apply an interpolated pose. rider = rider/board frame; deckLocal = deck offset relative
   * to the rider (flip roll, shove-it yaw, manual pitch). distance = metres rolled (signed).
   */
  update(pos: Vector3, rider: Quaternion, deckLocal: Quaternion, distance: number, steer: number, crouch: number, state: string, dt: number): void {
    this.root.position.copy(pos);
    this.root.quaternion.copy(rider);
    if (state !== 'Grinding') this.wheelAngle += distance / cfg.wheelRadius;
    for (const w of this.wheels) w.rotation.x = this.wheelAngle;
    const k = (tau: number) => 1 - Math.exp(-dt / tau);
    this.popPitch = Math.max(0, this.popPitch - dt / 0.28);
    const pitch = -Math.sin(Math.min(1, this.popPitch) * Math.PI) * 0.45; // nose up, then level
    this.tmpE.set(pitch, 0, -steer * 0.08);
    this.board.quaternion.copy(deckLocal).multiply(this.tmpQ.setFromEuler(this.tmpE));
    this.crouch += (crouch - this.crouch) * k(0.06);
    const bailing = state === 'Bail';
    this.tumble = bailing ? this.tumble + dt * 9 : this.tumble * (1 - k(0.08));
    this.rider.scale.set(1, 1 - 0.28 * this.crouch, 1);
    this.rider.rotation.set(bailing ? this.tumble : 0, 0, -steer * 0.12 + (bailing ? Math.sin(this.tumble) * 0.6 : 0));
    this.rider.position.x = bailing ? Math.sin(this.tumble * 0.5) * 0.25 : 0;
    if (bailing) this.board.quaternion.multiply(this.tmpQ.setFromEuler(this.tmpE.set(0, 0, Math.min(Math.PI, this.tumble * 0.6))));
  }
}
