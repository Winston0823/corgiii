import {
  Bone, BoxGeometry, CapsuleGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute,
  Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, type Material, Object3D, PCFSoftShadowMap,
  PerspectiveCamera, Quaternion, Scene, Skeleton, SkinnedMesh, SphereGeometry, SRGBColorSpace, Uint16BufferAttribute,
  Vector3, WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createPainterlyMaterial, painterlyGlobals, painterlyPresets, type PainterlyOptions, type PainterlyPreset } from '../game/render/painterly/PainterlyMaterial';
import { environmentLook, loadPainterlyTextures, setupPainterlyEnvironment } from '../game/render/painterly/Environment';
import { Disposer } from '../game/core/Disposer';

export type BenchMode = 'split' | 'standard' | 'painterly';

/** GLB, or the base64 JSON packing for hosts that cannot serve .glb (scripts/pack-glb.mjs). */
async function fetchGlb(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (res.ok) return res.arrayBuffer();
  const alt = await fetch(url + '.b64.json');
  if (!alt.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bin = atob(((await alt.json()) as { glb: string }).glb);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

interface Pair {
  mesh: Mesh;
  std: Material;
  paint: Material;
}

/**
 * Painterly visual benchmark (spec §9, P4): a locked-camera, locked-light scene rendered
 * as an A/B split (standard lit left, painterly right) so look changes are judged
 * independently of gameplay. Covers static Blender meshes, instanced alpha foliage, an
 * animated skinned mesh, shadows and fog.
 */
export class Benchmark {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(50, 1, 0.1, 400);
  mode: BenchMode = 'split';
  orbit = false;
  private pairs: Pair[] = [];
  private bones: Bone[] = [];
  private raf = 0;
  private t0 = performance.now();
  private last = performance.now();
  private frames: number[] = [];
  private disposer = new Disposer();
  stats = { median: 0, p95: 0, calls: 0, triangles: 0, programs: 0 };
  onStats?: (s: Benchmark['stats']) => void;

  private constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.autoClear = false;
  }

  static async create(canvas: HTMLCanvasElement, base: string): Promise<Benchmark> {
    const b = new Benchmark(canvas);
    const textures = await loadPainterlyTextures(base, b.renderer);
    const env = setupPainterlyEnvironment(b.scene, b.renderer, textures);
    env.sun.castShadow = true;
    env.sun.shadow.mapSize.set(2048, 2048);
    const sc = env.sun.shadow.camera;
    sc.left = -10; sc.right = 10; sc.top = 10; sc.bottom = -10; sc.near = 1; sc.far = 70;
    env.sun.shadow.bias = -0.0006;
    env.sun.shadow.normalBias = 0.04;

    const gltf = await new GLTFLoader().parseAsync(await fetchGlb(base + 'bench/bench.glb'), '');
    let bushGeo: Mesh['geometry'] | null = null;
    gltf.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const preset = (o.userData.material as PainterlyPreset) ?? 'stone';
      if (o.name.includes('bush')) {
        bushGeo = o.geometry;
        o.visible = false;
        return;
      }
      b.pair(o, preset);
    });
    b.scene.add(gltf.scene);
    if (bushGeo) b.addFoliage(bushGeo, textures.leaf);
    b.addBoardAndCorgi();
    b.camera.position.set(4.2, 2.6, 5.2);
    b.camera.lookAt(0.6, 1.0, -2.6);
    b.disposer.listen(window, 'resize', () => b.resize());
    b.resize();
    return b;
  }

  /** Register a mesh with a standard-lit and a painterly material built from one preset. */
  private pair(mesh: Mesh, preset: PainterlyPreset, extra: Partial<PainterlyOptions> = {}): void {
    const o: PainterlyOptions = { ...painterlyPresets[preset], ...extra };
    const paint = createPainterlyMaterial(o);
    const std = new MeshStandardMaterial({
      color: new Color(o.color), map: o.map ?? null, alphaTest: o.alphaTest ?? 0,
      roughness: preset === 'metal' ? 0.35 : 0.85, metalness: preset === 'metal' ? 0.7 : 0, side: o.side,
    });
    mesh.material = paint;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.pairs.push({ mesh, std, paint });
  }

  private addFoliage(geo: Mesh['geometry'], leaf: NonNullable<PainterlyOptions['map']>): void {
    const spots: Array<[number, number, number]> = [[-5.8, -1.2, 1.1], [-5.2, -6.8, 1.0], [0.4, -6.9, 1.3], [6.4, -6.6, 0.9], [4.6, -1.4, 0.8], [-2.8, 0.6, 0.7], [4.8, -8.2, 1.1], [-7.0, -4.4, 0.9], [-1.2, -8.8, 1.2]];
    const inst = new InstancedMesh(geo, undefined, spots.length);
    const m = new Matrix4(), q = new Quaternion(), s = new Vector3();
    spots.forEach(([x, z, k], i) => {
      q.setFromAxisAngle(new Vector3(0, 1, 0), i * 1.7);
      s.setScalar(k);
      inst.setMatrixAt(i, m.compose(new Vector3(x, 0, z), q, s));
    });
    this.scene.add(inst);
    this.pair(inst, 'foliage', { map: leaf, side: DoubleSide });
  }

  /** Painted board + an animated *skinned* corgi stand-in (validates skinning in the shader). */
  private addBoardAndCorgi(): void {
    const g = new Group();
    g.position.set(1.4, 0, -0.6);
    g.rotation.y = 0.6;
    const deck = new Mesh(new BoxGeometry(0.23, 0.02, 0.8), undefined);
    deck.position.y = 0.11;
    this.pair(deck, 'paintedPink');
    g.add(deck);
    for (const z of [0.24, -0.24]) {
      const truck = new Mesh(new BoxGeometry(0.18, 0.03, 0.04), undefined);
      truck.position.set(0, 0.075, z);
      this.pair(truck, 'metal');
      g.add(truck);
      for (const x of [0.08, -0.08]) {
        const w = new Mesh(new CylinderGeometry(0.035, 0.035, 0.035, 16), undefined);
        w.rotation.z = Math.PI / 2;
        w.position.set(x, 0.035, z);
        this.pair(w, 'paintedPink', { color: '#f6d365', brush: 0.4 });
        g.add(w);
      }
    }
    g.add(this.skinnedCorgi());
    this.scene.add(g);
  }

  private skinnedCorgi(): Object3D {
    const geo = new CapsuleGeometry(0.12, 0.34, 8, 16);
    geo.rotateX(Math.PI / 2); // lie along z
    const pos = geo.attributes.position;
    const idx: number[] = [], wts: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i); // -0.29 .. 0.29
      const t = (z + 0.29) / 0.58;
      const seg = Math.min(1.999, t * 2);
      const i0 = Math.floor(seg);
      const f = seg - i0;
      idx.push(i0, i0 + 1, 0, 0);
      wts.push(1 - f, f, 0, 0);
    }
    geo.setAttribute('skinIndex', new Uint16BufferAttribute(idx, 4));
    geo.setAttribute('skinWeight', new Float32BufferAttribute(wts, 4));
    const root = new Bone(), mid = new Bone(), front = new Bone();
    root.position.z = -0.29;
    mid.position.z = 0.29;
    front.position.z = 0.29;
    root.add(mid);
    mid.add(front);
    this.bones = [root, mid, front];
    const body = new SkinnedMesh(geo, undefined);
    body.add(root);
    body.bind(new Skeleton(this.bones));
    body.position.y = 0.3;
    this.pair(body, 'fur');
    const head = new Mesh(new SphereGeometry(0.11, 24, 16), undefined);
    head.position.set(0, 0.1, 0.06);
    this.pair(head, 'fur');
    front.add(head);
    const snout = new Mesh(new SphereGeometry(0.06, 16, 12), undefined);
    snout.position.set(0, -0.02, 0.1);
    this.pair(snout, 'furCream');
    head.add(snout);
    for (const x of [0.06, -0.06]) {
      const ear = new Mesh(new ConeGeometry(0.05, 0.12, 12), undefined);
      ear.position.set(x, 0.11, -0.02);
      ear.rotation.z = -x * 6;
      this.pair(ear, 'fur');
      head.add(ear);
    }
    const belly = new Mesh(new SphereGeometry(0.1, 16, 12), undefined);
    belly.scale.set(1, 0.8, 2.2);
    belly.position.set(0, -0.04, 0.29);
    this.pair(belly, 'furCream');
    root.add(belly);
    return body;
  }

  setMode(m: BenchMode): void {
    this.mode = m;
  }

  start(): void {
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(t);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private frame(t: number): void {
    const dt = (t - this.last) / 1000;
    this.last = t;
    this.frames.push(dt * 1000);
    if (this.frames.length > 240) this.frames.shift();
    const time = (t - this.t0) / 1000;
    // Animated skinned mesh: breathing bend + head bob (in-place, no root motion).
    if (this.bones.length) {
      this.bones[1].rotation.x = Math.sin(time * 2.2) * 0.12;
      this.bones[2].rotation.x = Math.sin(time * 2.2 + 0.8) * 0.16;
      this.bones[0].rotation.y = Math.sin(time * 1.3) * 0.1;
    }
    if (this.orbit) {
      const a = time * 0.15;
      this.camera.position.set(Math.sin(a) * 8.5, 2.6, Math.cos(a) * 8.5 - 2.6);
      this.camera.lookAt(0.6, 1.0, -2.6);
    }
    const r = this.renderer;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    r.clear();
    let calls = 0, tris = 0;
    // Side-by-side A/B: the SAME full view rendered into each half (aspect adjusted).
    const draw = (which: 'std' | 'paint', x: number, width: number) => {
      for (const p of this.pairs) p.mesh.material = p[which];
      this.camera.aspect = width / Math.max(1, h);
      this.camera.updateProjectionMatrix();
      r.setViewport(x, 0, width, h);
      r.setScissor(x, 0, width, h);
      r.setScissorTest(true);
      r.render(this.scene, this.camera);
      calls += r.info.render.calls;
      tris += r.info.render.triangles;
    };
    if (this.mode === 'split') {
      draw('std', 0, Math.floor(w / 2));
      draw('paint', Math.floor(w / 2), w - Math.floor(w / 2));
    } else draw(this.mode === 'standard' ? 'std' : 'paint', 0, w);
    r.setScissorTest(false);
    if (this.frames.length % 30 === 0) {
      const sorted = [...this.frames].sort((a, b) => a - b);
      this.stats = {
        median: sorted[Math.floor(sorted.length / 2)],
        p95: sorted[Math.floor(sorted.length * 0.95)],
        calls,
        triangles: tris,
        programs: r.info.programs?.length ?? 0,
      };
      this.onStats?.(this.stats);
    }
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  /** Artist controls (dev): direct access to the shared painterly uniforms and look. */
  get uniforms() {
    return painterlyGlobals;
  }
  get look() {
    return environmentLook;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.disposer.dispose();
    this.scene.traverse((o) => {
      const m = o as Mesh;
      m.geometry?.dispose();
    });
    for (const p of this.pairs) {
      p.std.dispose();
      p.paint.dispose();
    }
    this.renderer.dispose();
  }
}
