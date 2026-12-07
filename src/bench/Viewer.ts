import {
  CircleGeometry, Mesh, PCFSoftShadowMap, PerspectiveCamera, Quaternion, Scene, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CorgiAvatar, type AvatarFrame } from '../game/player/CorgiAvatar';
import { createPainterlyMaterial, painterlyPresets } from '../game/render/painterly/PainterlyMaterial';
import { loadPainterlyTextures, setupPainterlyEnvironment } from '../game/render/painterly/Environment';
import { physicsConfig as cfg } from '../config/physics';

/** Synthetic physics states for inspecting every animation layer of the avatar. */
export const VIEWER_STATES = {
  idle: { state: 'Grounded', speed: 0 },
  rolling: { state: 'Grounded', speed: 5 },
  push: { state: 'Grounded', speed: 3, event: 'push' },
  carve_L: { state: 'Grounded', speed: 5, steer: -1 },
  carve_R: { state: 'Grounded', speed: 5, steer: 1 },
  crouch: { state: 'Crouched', speed: 4, crouch: 1 },
  ollie_prep: { state: 'Crouched', speed: 4, ollieCharge: 0.3 },
  air: { state: 'Airborne', speed: 5 },
  kickflip: { state: 'Airborne', speed: 5, flipping: true },
  spin: { state: 'Airborne', speed: 5, spinRate: 6 },
  land: { state: 'Grounded', speed: 4, event: 'land' },
  grind: { state: 'Grinding', speed: 4 },
  manual: { state: 'Manual', speed: 4 },
  wobble: { state: 'Grounded', speed: 4, wobble: 0.4 },
  bail: { state: 'Bail', speed: 2 },
  recovery: { state: 'Recovery', speed: 0 },
  celebrate: { state: 'Grounded', speed: 2, event: 'trick' },
} as const;
export type ViewerState = keyof typeof VIEWER_STATES;

/**
 * Character viewer (#viewer): the in-game CorgiAvatar (same materials, clip blending,
 * procedural blink/pant/springs) under the painterly environment, driven by synthetic states.
 * Exposed as window.__viewer for deterministic stepping in browser tests.
 */
export class Viewer {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(35, 1, 0.05, 200);
  avatar!: CorgiAvatar;
  state: ViewerState = 'idle';
  yaw = 0.6;
  pitch = 0.12;
  distance = 2.2;
  auto = true;
  /** Look-at point (default: whole corgi; set near the head for face close-ups). */
  readonly target = new Vector3(0, 0.45, 0);
  private raf = 0;
  private last = 0;
  private readonly frame: AvatarFrame = {
    pos: new Vector3(0, cfg.rideHeight, 0), rider: new Quaternion(), deckLocal: new Quaternion(), velocity: new Vector3(),
    rolled: 0, steer: 0, crouch: 0, ollieCharge: 0, state: 'Grounded', speed: 0, spinRate: 0, flipping: false, wobble: 0, dt: 1 / 60,
  };
  private flipAngle = 0;
  private spinAngle = 0;

  private constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
  }

  static async create(canvas: HTMLCanvasElement, base: string): Promise<Viewer> {
    const v = new Viewer(canvas);
    const tex = await loadPainterlyTextures(base, v.renderer);
    const env = setupPainterlyEnvironment(v.scene, v.renderer, tex);
    env.sun.castShadow = true;
    env.sun.shadow.mapSize.set(2048, 2048);
    const sc = env.sun.shadow.camera;
    sc.left = -2; sc.right = 2; sc.top = 2; sc.bottom = -2;
    env.sun.shadow.normalBias = 0.02;
    const ground = new Mesh(new CircleGeometry(6, 48).rotateX(-Math.PI / 2), createPainterlyMaterial({ ...painterlyPresets.stoneFlat, color: '#e8e2ea' }));
    ground.receiveShadow = true;
    v.scene.add(ground);
    const load = async (p: string) => {
      const r = await fetch(base + p);
      if (r.ok) return r.arrayBuffer();
      const j = (await (await fetch(base + p + '.b64.json')).json()) as { glb: string };
      return Uint8Array.from(atob(j.glb), (c) => c.charCodeAt(0)).buffer;
    };
    const loader = new GLTFLoader();
    const [c, b] = await Promise.all([loader.parseAsync(await load('characters/corgi.glb'), ''), loader.parseAsync(await load('characters/board.glb'), '')]);
    v.avatar = new CorgiAvatar(c, b, 'painterly');
    v.scene.add(v.avatar.root);
    addEventListener('resize', () => v.resize());
    v.resize();
    return v;
  }

  setState(s: ViewerState): void {
    this.state = s;
    const d = VIEWER_STATES[s] as Record<string, unknown>;
    if (d.event === 'push') this.avatar.push();
    if (d.event === 'land') this.avatar.land('clean');
    if (d.event === 'trick') this.avatar.trick(true);
    this.flipAngle = 0;
    this.spinAngle = 0;
  }

  /** Advance the avatar by dt seconds (deterministic, used by tests and the render loop). */
  step(dt: number): void {
    const d = VIEWER_STATES[this.state] as Record<string, number | string | boolean | undefined>;
    const f = this.frame;
    f.dt = dt;
    f.state = d.state as string;
    f.speed = (d.speed as number) ?? 0;
    f.steer = (d.steer as number) ?? 0;
    f.crouch = (d.crouch as number) ?? 0;
    f.ollieCharge = (d.ollieCharge as number) ?? 0;
    f.spinRate = (d.spinRate as number) ?? 0;
    f.flipping = !!d.flipping;
    f.wobble = (d.wobble as number) ?? 0;
    f.velocity.set(0, 0, f.speed);
    f.rolled = f.speed * dt;
    f.pos.set(0, cfg.rideHeight + (f.state === 'Airborne' ? 0.35 : 0), 0);
    this.spinAngle += f.spinRate * dt;
    f.rider.setFromAxisAngle(new Vector3(0, 1, 0), this.spinAngle);
    if (f.flipping) this.flipAngle += cfg.flipRate * dt;
    f.deckLocal.setFromAxisAngle(new Vector3(0, 0, 1), this.flipAngle);
    if (f.state === 'Manual') f.deckLocal.setFromAxisAngle(new Vector3(1, 0, 0), (-cfg.manualPitchDeg * Math.PI) / 180);
    this.avatar.update(f);
  }

  render(): void {
    const t = this.target;
    this.camera.position.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch)).multiplyScalar(this.distance).add(t);
    this.camera.lookAt(t);
    this.renderer.render(this.scene, this.camera);
  }

  start(): void {
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      if (this.auto) this.yaw += dt * 0.3;
      this.step(dt);
      this.render();
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
  }

  resize(): void {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  dispose(): void {
    this.stop();
    this.avatar.dispose();
    this.renderer.dispose();
  }
}
