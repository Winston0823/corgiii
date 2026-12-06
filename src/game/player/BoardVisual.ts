import {
  BoxGeometry, CapsuleGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, Quaternion,
  SphereGeometry, Vector3, ConeGeometry,
} from 'three';
import { physicsConfig as cfg } from '../../config/physics';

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

  constructor() {
    const deckMat = new MeshStandardMaterial({ color: '#e46b9a', roughness: 0.7 });
    const gripMat = new MeshStandardMaterial({ color: '#3a3340', roughness: 0.95 });
    const truckMat = new MeshStandardMaterial({ color: '#b9bec7', roughness: 0.35, metalness: 0.6 });
    const wheelMat = new MeshStandardMaterial({ color: '#f6d365', roughness: 0.6 });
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
    const fur = new MeshStandardMaterial({ color: '#e0a15c', roughness: 0.9 });
    const cream = new MeshStandardMaterial({ color: '#f7f1e4', roughness: 0.9 });
    const dark = new MeshStandardMaterial({ color: '#30313a', roughness: 0.5 });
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

  /** Apply an interpolated pose. distance = metres rolled this frame (signed). */
  update(pos: Vector3, q: Quaternion, distance: number, steer: number, crouching: boolean, dt: number): void {
    this.root.position.copy(pos);
    this.root.quaternion.copy(q);
    this.wheelAngle += distance / cfg.wheelRadius;
    for (const w of this.wheels) w.rotation.x = this.wheelAngle;
    this.board.rotation.z = -steer * 0.08; // visual truck lean only
    this.crouch += ((crouching ? 1 : 0) - this.crouch) * (1 - Math.exp(-dt / 0.06));
    this.rider.scale.set(1, 1 - 0.25 * this.crouch, 1);
    this.rider.rotation.z = -steer * 0.12;
  }
}
