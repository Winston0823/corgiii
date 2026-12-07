import { Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { physicsConfig } from '../config/physics';
import { defaultPadButtons, gamepadConfig } from '../config/controls';
import { cameraConfig } from '../config/camera';
import type { SettingsStore, Settings } from './core/Settings';
import { AssetRegistry, type ProgressFn } from './core/AssetRegistry';
import { Disposer } from './core/Disposer';
import { FixedClock } from './core/FixedClock';
import { Simulation, createSnapshot, copySnapshot } from './core/Simulation';
import { InputState } from './input/InputState';
import { KeyboardSource } from './input/KeyboardSource';
import { GamepadSource } from './input/GamepadSource';
import { emptyFrame, wasPressed } from './input/actions';
import type { LevelCollisionData } from './levels/LevelCollision';
import { Renderer } from './render/Renderer';
import { applyLevelMaterials, loadLevelTextures, type LevelTextures } from './render/levelMaterials';
import { localBestTimes, type CourseHud } from './levels/CourseTracker';
import { BoardVisual, painterlyFactory, standardFactory } from './player/BoardVisual';
import { CorgiAvatar } from './player/CorgiAvatar';
import { loadPainterlyTextures, setupPainterlyEnvironment } from './render/painterly/Environment';
import { ChaseCamera } from './camera/ChaseCamera';
import { DebugPanel } from './debug/DebugPanel';
import { ReplayPlayer, ReplayRecorder, type ReplayData } from './debug/Replay';

/**
 * Load a GLB; if the host cannot serve .glb (e.g. the claude.ai artifact preview), fall
 * back to `<name>.b64.json` = { "glb": "<base64>" } produced by scripts/pack-glb.mjs.
 */
export async function loadGlb(assets: AssetRegistry, path: string, onProgress: ProgressFn): Promise<ArrayBuffer> {
  try {
    return await assets.fetchBuffer(path, onProgress);
  } catch {
    const { glb } = await assets.fetchJson<{ glb: string }>(path + '.b64.json', onProgress);
    const bin = atob(glb);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
}

export interface HudState {
  speed: number;
  state: string;
  device: 'keyboard' | 'gamepad';
  replay: 'idle' | 'recording' | 'playing';
  /** Recent banked tricks / bails, newest last (shown only briefly, spec §11). */
  feed: Array<{ id: number; text: string; kind: 'trick' | 'bail' | 'course' }>;
  paused: boolean;
  gamepad: boolean;
  /** Present on levels with a challenge course. */
  course: CourseHud | null;
}

/**
 * Browser runtime. React mounts it once; it never re-renders per frame (spec §4).
 * Loop: real dt -> FixedClock -> N fixed sim ticks (input edges latched) -> interpolate
 * previous/current snapshots -> visuals, camera, debug -> draw.
 */
export class Game {
  private readonly clock = new FixedClock({ hz: physicsConfig.fixedHz, maxStepsPerFrame: physicsConfig.maxStepsPerFrame, maxFrameDelta: physicsConfig.maxFrameDelta });
  private readonly frame = emptyFrame();
  private prev = createSnapshot();
  private curr = createSnapshot();
  private readonly renderPos = new Vector3();
  private readonly renderQuat = new Quaternion();
  private readonly renderDeck = new Quaternion();
  private readonly deckLocal = new Quaternion();
  private feed: HudState['feed'] = [];
  private feedId = 0;
  private readonly lastRenderPos = new Vector3();
  private readonly fwd = new Vector3();
  private raf = 0;
  private lastT = 0;
  private running = false;
  private hudAcc = 0;
  private recorder: ReplayRecorder;
  private player: ReplayPlayer | null = null;
  private lastReplay: ReplayData | null = null;
  private paused = false;
  private prevPauseHeld = false;
  private orbitDx = 0;
  private orbitDy = 0;
  private dragging = false;
  private recenterQueued = false;
  avatar: CorgiAvatar | null = null;
  onHud?: (h: HudState) => void;
  /** Called when the game pauses/unpauses itself (Esc / Start / hidden tab). */
  onPauseChange?: (paused: boolean) => void;

  private constructor(
    private readonly sim: Simulation,
    private readonly renderer: Renderer,
    private readonly visual: BoardVisual,
    private readonly cam: ChaseCamera,
    private readonly debug: DebugPanel,
    private readonly gamepad: GamepadSource,
    private readonly keyboard: KeyboardSource,
    private readonly input: InputState,
    private readonly disposer: Disposer,
    private readonly settings: SettingsStore,
  ) {
    this.recorder = new ReplayRecorder(sim.spawnId, 'p1-' + physicsConfig.fixedHz);
  }

  static async create(canvas: HTMLCanvasElement, overlay: HTMLElement, settings: SettingsStore, onProgress: ProgressFn): Promise<Game> {
    const assets = new AssetRegistry(import.meta.env.BASE_URL + 'assets');
    const level = settings.get().level;
    const [collision, glb, corgiGlb, boardGlb] = await Promise.all([
      assets.fetchJson<LevelCollisionData>(`levels/${level}.collision.json`, onProgress),
      loadGlb(assets, `levels/${level}.glb`, onProgress),
      loadGlb(assets, 'characters/corgi.glb', onProgress).catch((e) => (console.warn('corgi.glb', e), null)),
      loadGlb(assets, 'characters/board.glb', onProgress).catch((e) => (console.warn('board.glb', e), null)),
    ]);
    let storage: Storage | null = null;
    try { storage = window.localStorage; } catch { /* blocked */ }
    const sim = await Simulation.create(collision, { spawnId: collision.spawns[0].id, bestTimes: localBestTimes(storage) });
    const renderer = new Renderer(canvas, settings.get().quality);
    const painterly = settings.get().look === 'painterly';
    let levelTex: LevelTextures | null = null;
    if (painterly) {
      const base = import.meta.env.BASE_URL + 'assets/';
      const [textures, extra] = await Promise.all([loadPainterlyTextures(base, renderer.renderer), loadLevelTextures(base).catch(() => null)]);
      const env = setupPainterlyEnvironment(renderer.scene, renderer.renderer, textures);
      renderer.useLights(env.sun, env.fill);
      levelTex = { leaf: textures.leaf, banner: extra?.banner, decal: extra?.decal };
    }
    const gltf = await new GLTFLoader().parseAsync(glb, '');
    applyLevelMaterials(gltf.scene, painterly, levelTex);
    renderer.scene.add(gltf.scene);
    const visual = new BoardVisual(painterly ? painterlyFactory : standardFactory);
    let avatar: CorgiAvatar | null = null;
    if (corgiGlb && boardGlb) {
      try {
        const loader = new GLTFLoader();
        const [c, b] = await Promise.all([loader.parseAsync(corgiGlb, ''), loader.parseAsync(boardGlb, '')]);
        avatar = new CorgiAvatar(c, b, painterly ? 'painterly' : 'graybox');
        renderer.scene.add(avatar.root);
      } catch (e) {
        console.warn('Corgi avatar failed, using the placeholder', e);
      }
    }
    if (!avatar) renderer.scene.add(visual.root);
    const cam = new ChaseCamera(renderer.camera, sim.physics.world);
    const debug = new DebugPanel(overlay, renderer.scene);
    const input = new InputState();
    const disposer = new Disposer();
    const keyboard = new KeyboardSource(input, () => settings.get().keyBindings, disposer);
    const gamepad = new GamepadSource(input, () => defaultPadButtons, () => settings.get().rightStick, gamepadConfig);
    const game = new Game(sim, renderer, visual, cam, debug, gamepad, keyboard, input, disposer, settings);
    game.avatar = avatar;
    game.attach();
    return game;
  }

  private attach(): void {
    const d = this.disposer;
    const ev = this.sim.events;
    const push = (text: string, kind: 'trick' | 'bail' | 'course') => {
      this.feed = [...this.feed, { id: ++this.feedId, text, kind }].slice(-4);
      const id = this.feedId;
      setTimeout(() => (this.feed = this.feed.filter((f) => f.id !== id)), 2600);
    };
    d.add(ev.on('TrickDetected', (e) => push(e.grindTime ? `${e.name} ${e.grindTime.toFixed(1)}s` : e.name, 'trick')));
    d.add(ev.on('Bail', () => push('bail!', 'bail')));
    const course = this.sim.course;
    if (course) {
      d.add(ev.on('CourseStart', () => push(`${course.course.name}: go!`, 'course')));
      d.add(ev.on('Checkpoint', (e) => { if (course.next > 1 && course.next < course.course.checkpoints.length) push(`checkpoint ${course.next - 1}/${course.course.checkpoints.length - 2}`, 'course'); void e; }));
      d.add(ev.on('CourseRespawn', () => push('back to the checkpoint', 'bail')));
      d.add(ev.on('CourseFinish', (e) => {
        push(`${e.time.toFixed(2)} s${e.medal ? ` · ${e.medal}` : ''}${e.newBest ? ' · new best!' : ''}`, 'course');
        this.avatar?.trick(true);
      }));
    }
    d.add(ev.on('Takeoff', (e) => e.reason === 'pop' && this.visual.pop()));
    d.add(ev.on('Push', () => this.avatar?.push()));
    d.add(ev.on('Land', (e) => this.avatar?.land(e.quality)));
    d.add(ev.on('TrickDetected', () => this.avatar?.trick()));
    d.listen(window, 'resize', () => this.renderer.resize());
    d.listen(document, 'visibilitychange', () => {
      if (document.hidden) this.pause();
      else this.resume();
    });
    d.listen(window, 'blur', () => this.input.clear());
    // Mouse orbit: drag on the canvas (spec §6). Pointer capture keeps the drag when leaving it.
    const canvas = this.renderer.canvas;
    d.listen(canvas, 'pointerdown', (e: Event) => {
      const pe = e as PointerEvent;
      this.dragging = true;
      canvas.setPointerCapture?.(pe.pointerId);
      canvas.focus();
    });
    d.listen(canvas, 'pointerup', () => (this.dragging = false));
    d.listen(canvas, 'pointercancel', () => (this.dragging = false));
    d.listen(canvas, 'pointermove', (e: Event) => {
      if (!this.dragging || this.paused) return;
      const pe = e as PointerEvent;
      this.orbitDx += pe.movementX;
      this.orbitDy += pe.movementY;
    });
    d.listen(canvas, 'contextmenu', (e: Event) => e.preventDefault());
    d.add(this.settings.subscribe((st) => this.applySettings(st)));
    this.applySettings(this.settings.get());
    this.sim.snapshot(this.curr);
    copySnapshot(this.curr, this.prev);
    this.lastRenderPos.copy(this.curr.position);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastT = performance.now();
    const loop = (t: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      this.frameStep(t);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Paused is a clock state, not a physical state mutation (spec §5.8). */
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.clock.pause();
    this.input.clear();
    this.keyboard.enabled = false;
    this.onPauseChange?.(true);
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.clock.resume();
    this.input.clear();
    this.keyboard.enabled = true;
    this.lastT = performance.now();
    this.onPauseChange?.(false);
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /** Rebinding: hand the next key press to the settings UI. */
  captureNextKey(fn: (code: string) => void): void {
    this.keyboard.capture = fn;
  }

  resetRider(): void {
    this.sim.reset(this.sim.spawnId, 'manual');
    this.cam.snap();
  }

  private applySettings(s: Settings): void {
    this.sim.board.assist = s.assist;
    this.input.toggles.clear();
    if (s.pumpMode === 'toggle') this.input.toggles.add('pump');
    this.applyCamera(s);
    this.input.clear();
  }

  private applyCamera(s: Settings): void {
    this.cam.opts = { profile: this.courseRunning ? 'platforming' : s.cameraProfile, fov: s.fov, reducedMotion: s.reducedMotion };
  }

  /** Debug helpers exposed for the panel buttons and browser tests. */
  toggleRecord(): void {
    if (this.recorder.recording) {
      this.lastReplay = this.recorder.stop();
      try { localStorage.setItem('corgi-skate:last-replay', JSON.stringify(this.lastReplay)); } catch { /* storage may be unavailable */ }
    } else {
      this.sim.reset(this.sim.spawnId, 'manual');
      this.recorder.start(this.sim.spawnId);
    }
  }

  playReplay(): void {
    if (!this.lastReplay) return;
    this.sim.reset(this.lastReplay.spawnId, 'manual');
    this.player = new ReplayPlayer(this.lastReplay);
    this.cam.snap();
  }

  private courseRunning = false;

  /** Pause-menu shortcuts. */
  goToCourse(): void {
    this.sim.goToCourse();
    this.cam.snap();
  }

  nextSpawn(): void {
    this.sim.nextSpawn();
    this.cam.snap();
  }

  get hasCourse(): boolean {
    return this.sim.course !== null;
  }

  get simulation(): Simulation {
    return this.sim;
  }

  private frameStep(t: number): void {
    const dt = Math.max(0, (t - this.lastT) / 1000);
    this.lastT = t;
    this.gamepad.poll(t);
    // Pause toggles outside the fixed tick so it works while the clock is stopped.
    const pauseHeld = this.input.isHeld('pause');
    if (pauseHeld && !this.prevPauseHeld) this.paused ? this.resume() : this.pause();
    this.prevPauseHeld = pauseHeld;
    const steps = this.clock.advance(dt);
    for (let i = 0; i < steps; i++) {
      copySnapshot(this.curr, this.prev);
      const f = this.input.consumeFrame(this.frame);
      if (wasPressed(f, 'debug')) this.debug.setVisible(!this.debug.visible);
      if (wasPressed(f, 'reset') || wasPressed(f, 'spawnNext')) this.cam.snap();
      if (wasPressed(f, 'recenter')) this.recenterQueued = true;
      if (this.player) {
        this.player.next(f);
        if (this.player.done) this.player = null;
      } else this.recorder.push(f);
      this.sim.step(f);
      this.sim.snapshot(this.curr);
      if (this.curr.position.distanceToSquared(this.prev.position) > 4) copySnapshot(this.curr, this.prev); // teleport (reset)
    }
    // Course runs use the wider platforming camera (spec §6), then hand back to the setting.
    const running = this.sim.course?.state === 'running';
    if (running !== this.courseRunning) {
      this.courseRunning = running; // no input.clear(): held keys must survive the switch
      this.applyCamera(this.settings.get());
    }
    const a = this.clock.alpha;
    this.renderPos.lerpVectors(this.prev.position, this.curr.position, a);
    this.renderQuat.slerpQuaternions(this.prev.quaternion, this.curr.quaternion, a);
    this.renderDeck.slerpQuaternions(this.prev.deckQuaternion, this.curr.deckQuaternion, a);
    this.deckLocal.copy(this.renderQuat).invert().multiply(this.renderDeck);
    this.fwd.set(0, 0, 1).applyQuaternion(this.renderQuat);
    const rolled = this.renderPos.clone().sub(this.lastRenderPos).dot(this.fwd);
    this.lastRenderPos.copy(this.renderPos);
    const b = this.sim.board;
    const crouch = b.crouching ? 1 : Math.min(1, b.ollieCharge / physicsConfig.crouchChargeMax + (b.ollieCharge > 0 ? 0.4 : 0));
    if (this.avatar) {
      const c = this.curr;
      this.avatar.update({
        pos: this.renderPos, rider: this.renderQuat, deckLocal: this.deckLocal, velocity: c.velocity,
        rolled: Math.abs(rolled) < 2 ? rolled : 0, steer: b.steer, crouch: b.crouching ? 1 : 0, ollieCharge: b.ollieCharge,
        state: c.state, speed: c.speed, spinRate: c.air.spinRate,
        flipping: Math.abs(b.tricks.rollTarget - b.tricks.roll) > 0.05 || Math.abs(b.tricks.deckYawTarget - b.tricks.deckYaw) > 0.05,
        wobble: c.wobble, dt,
      });
    } else this.visual.update(this.renderPos, this.renderQuat, this.deckLocal, Math.abs(rolled) < 2 ? rolled : 0, b.steer, crouch, this.curr.state, dt);
    const st = this.settings.get();
    const mouse = cameraConfig.mouseRadPerPx * st.mouseSensitivity;
    const stick = gamepadConfig.cameraStickRate * st.stickSensitivity * (dt || 1 / 60);
    const inv = st.invertY ? -1 : 1;
    const sn = this.curr.supportNormal;
    this.cam.update({
      riderPos: this.renderPos,
      velocity: this.curr.velocity,
      boardFwd: this.fwd,
      supportNormal: sn,
      airborne: this.curr.state === 'Airborne' || this.curr.state === 'Grinding',
      orbitYaw: this.paused ? 0 : -this.orbitDx * mouse - this.gamepad.look.x * stick,
      orbitPitch: this.paused ? 0 : (this.orbitDy * mouse + this.gamepad.look.y * stick) * inv,
      recenter: this.recenterQueued,
      dt: dt || 1 / 60,
    });
    this.orbitDx = this.orbitDy = 0;
    this.recenterQueued = false;
    this.renderer.followShadow(this.renderPos);
    const c = this.curr;
    this.debug.update(this.curr, dt, steps, {
      air: `spin ${c.air.spinDeg.toFixed(0)}° roll ${c.air.rollDeg.toFixed(0)}° shove ${c.air.deckYawDeg.toFixed(0)}°`,
      rail: c.grind ? `${c.grind.railId} ${c.grind.type} s=${c.grind.s.toFixed(2)} v=${c.grind.speed.toFixed(2)}` : '-',
      manual: c.state === 'Manual' ? c.manualBalance.toFixed(2) : '-',
      landing: c.landing,
      spawn: this.sim.spawnId,
      replay: this.player ? 'playing' : this.recorder.recording ? 'recording' : 'idle',
      assist: b.assist,
    });
    this.renderer.render();
    this.hudAcc += dt;
    if (this.onHud && this.hudAcc > 0.1) {
      this.hudAcc = 0;
      this.onHud({ speed: this.curr.speed, state: this.curr.state, device: this.input.lastDevice, replay: this.player ? 'playing' : this.recorder.recording ? 'recording' : 'idle', feed: this.feed, paused: this.paused, gamepad: this.gamepad.connected, course: this.sim.course?.hud() ?? null });
    }
  }

  dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.disposer.dispose();
    this.keyboard.enabled = false;
    this.debug.dispose();
    this.avatar?.dispose();
    this.renderer.dispose();
    this.sim.dispose();
  }
}
