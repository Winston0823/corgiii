import {
  ACESFilmicToneMapping, Color, DirectionalLight, Fog, HemisphereLight, PCFSoftShadowMap,
  PerspectiveCamera, Scene, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';
import { graphicsPresets, type GraphicsQuality } from '../../config/graphics';
import { cameraConfig } from '../../config/camera';

/** WebGL2 renderer, scene, and one sun whose bounded shadow region follows the player. */
export class Renderer {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  sun: DirectionalLight;
  fill: HemisphereLight;
  private readonly sunOffset = new Vector3(-12, 22, -8);

  constructor(readonly canvas: HTMLCanvasElement, quality: GraphicsQuality = 'medium') {
    const q = graphicsPresets[quality];
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.maxPixelRatio));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = q.shadows;
    this.renderer.shadowMap.type = PCFSoftShadowMap;

    this.scene.background = new Color('#cfd8f0');
    this.scene.fog = new Fog('#d6d2ee', 45, 140);
    this.camera = new PerspectiveCamera(cameraConfig.fov, 1, cameraConfig.near, cameraConfig.far);

    // Graybox lighting; replaced by useSun() when the painterly environment is set up.
    this.fill = new HemisphereLight('#e9e6ff', '#8b7f9e', 1.1);
    this.scene.add(this.fill);
    this.sun = new DirectionalLight('#fff1d6', 2.2);
    this.sun.castShadow = q.shadows;
    this.sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
    const s = this.sun.shadow.camera;
    s.left = -14; s.right = 14; s.top = 14; s.bottom = -14; s.near = 1; s.far = 70;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.06;
    this.scene.add(this.sun, this.sun.target);
    this.resize();
  }

  /** Swap in the painterly environment's sun/fill, keeping the bounded shadow setup. */
  useLights(sun: DirectionalLight, fill: HemisphereLight): void {
    const old = this.sun;
    sun.castShadow = old.castShadow;
    sun.shadow.mapSize.copy(old.shadow.mapSize);
    const a = old.shadow.camera, b = sun.shadow.camera;
    b.left = a.left; b.right = a.right; b.top = a.top; b.bottom = a.bottom; b.near = a.near; b.far = a.far;
    sun.shadow.bias = old.shadow.bias;
    sun.shadow.normalBias = old.shadow.normalBias;
    this.scene.remove(old, old.target, this.fill);
    old.dispose();
    this.sun = sun;
    this.fill = fill;
    this.sunOffset.copy(sun.position).normalize().multiplyScalar(30);
  }

  /** Keep the bounded shadow region centred near the player. */
  followShadow(target: Vector3): void {
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).add(this.sunOffset);
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.scene.traverse((o) => {
      const m = o as unknown as { geometry?: { dispose(): void }; material?: { dispose(): void } | Array<{ dispose(): void }> };
      m.geometry?.dispose();
      if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
      else m.material?.dispose();
    });
    this.renderer.dispose();
  }
}
