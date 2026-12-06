import {
  BackSide, Color, DirectionalLight, Fog, HemisphereLight, Mesh, NeutralToneMapping, NoColorSpace,
  RepeatWrapping, SRGBColorSpace, Scene, ShaderMaterial, SphereGeometry, type Texture, TextureLoader,
  Vector3, type WebGLRenderer,
} from 'three';
import { painterlyGlobals } from './PainterlyMaterial';

/** Look settings for the painterly environment (artist controls, spec §9). */
export const environmentLook = {
  sunColor: '#ffdfa8',
  sunIntensity: 2.9,
  sunDirection: new Vector3(-0.62, 0.6, 0.5).normalize(), // upper left, behind the usual view: warm 3/4 light
  skyTop: '#6f9fe6',
  skyHorizon: '#fbe0d2',
  skyGround: '#e9d9ee',
  fillSky: '#b9c4ff',
  fillGround: '#efcfb8',
  fillIntensity: 1.0,
  fogColor: '#d9d3f2',
  fogNear: 28,
  fogFar: 150,
  exposure: 1.0,
};

/** Gradient sky dome with a soft sun glow; unaffected by fog, drawn behind everything. */
export function createSky(sunDir: Vector3): Mesh {
  const mat = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new Color(environmentLook.skyTop) },
      uHorizon: { value: new Color(environmentLook.skyHorizon) },
      uGround: { value: new Color(environmentLook.skyGround) },
      uSun: { value: sunDir.clone() },
      uSunColor: { value: new Color('#fff0cf') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize( position );
        vec4 p = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop, uHorizon, uGround, uSun, uSunColor;
      varying vec3 vDir;
      void main() {
        float h = vDir.y;
        vec3 c = h > 0.0 ? mix( uHorizon, uTop, pow( smoothstep( 0.0, 0.75, h ), 0.8 ) ) : mix( uHorizon, uGround, smoothstep( 0.0, -0.25, h ) );
        float s = max( dot( vDir, uSun ), 0.0 );
        c += uSunColor * ( pow( s, 64.0 ) * 0.6 + pow( s, 6.0 ) * 0.12 );
        gl_FragColor = vec4( c, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new Mesh(new SphereGeometry(300, 32, 16), mat);
  m.frustumCulled = false;
  m.renderOrder = -1;
  return m;
}

export interface PainterlyEnvironment {
  sun: DirectionalLight;
  fill: HemisphereLight;
  sky: Mesh;
  textures: { brush: Texture; leaf: Texture };
}

/** Load painterly textures. Brush is data (linear), leaf card is colour (sRGB). */
export async function loadPainterlyTextures(baseUrl: string, renderer: WebGLRenderer): Promise<{ brush: Texture; leaf: Texture }> {
  const loader = new TextureLoader();
  const [brush, leaf] = await Promise.all([
    loader.loadAsync(baseUrl + 'textures/brush.png'),
    loader.loadAsync(baseUrl + 'textures/leaf.png'),
  ]);
  brush.colorSpace = NoColorSpace;
  brush.wrapS = brush.wrapT = RepeatWrapping;
  brush.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  leaf.colorSpace = SRGBColorSpace;
  painterlyGlobals.uBrushMap.value = brush;
  return { brush, leaf };
}

/** Warm sun + lavender-blue fill + aerial-perspective fog + sky; tone mapping once at output. */
export function setupPainterlyEnvironment(scene: Scene, renderer: WebGLRenderer, textures: { brush: Texture; leaf: Texture }): PainterlyEnvironment {
  const L = environmentLook;
  renderer.toneMapping = NeutralToneMapping; // keeps pastel hue/saturation better than ACES
  renderer.toneMappingExposure = L.exposure;
  scene.background = new Color(L.skyHorizon);
  scene.fog = new Fog(L.fogColor, L.fogNear, L.fogFar);
  const fill = new HemisphereLight(L.fillSky, L.fillGround, L.fillIntensity);
  const sun = new DirectionalLight(L.sunColor, L.sunIntensity);
  sun.position.copy(L.sunDirection).multiplyScalar(30);
  const sky = createSky(L.sunDirection);
  scene.add(fill, sun, sun.target, sky);
  return { sun, fill, sky, textures };
}
