import { DoubleSide, type Material, Mesh, type Object3D, SRGBColorSpace, type Texture, TextureLoader } from 'three';
import { createGrayboxMaterial, surfaceColors } from './GrayboxMaterial';
import { createPainterlyMaterial, painterlyPresets, type PainterlyOptions } from './painterly/PainterlyMaterial';

/**
 * Surface id (glTF extras `surface`, set in Blender) -> material. One material per surface;
 * levels are exported with one render mesh per surface, so this is also one draw call each.
 * Palette after the hero concept: pale warm decks, lavender pool, candy-pink ramps, sage hedges.
 */
const painterlySurfaces: Record<string, PainterlyOptions> = {
  // lab surfaces (P1–P4 look)
  concrete: { ...painterlyPresets.stoneFlat, color: '#e8e2ea' },
  painted: { ...painterlyPresets.paintedConcrete, color: '#c4b0e6' },
  wood: { ...painterlyPresets.wood, color: '#e3b3c8' },
  metal: { ...painterlyPresets.metal },
  grass: { ...painterlyPresets.grass },
  // park surfaces (P6)
  deckTile: { ...painterlyPresets.stoneFlat, color: '#dcdbe8', brush: 1.0 },
  courseTop: { ...painterlyPresets.paintedConcrete, color: '#d6f0e2', brush: 1.0, rim: 0.9 },
  courseEdge: { ...painterlyPresets.paintedPink, color: '#9a78d6', brush: 0.6, rim: 0.8 },
  poolPaint: { ...painterlyPresets.paintedConcrete, color: '#b8a6ea', rim: 0.9 },
  pinkPaint: { ...painterlyPresets.paintedPink, color: '#f0a3c3' },
  stone: { ...painterlyPresets.stoneFlat, color: '#d9d0cc', brush: 1.35, rim: 0.7 },
  hedge: { ...painterlyPresets.grass, color: '#86b77a', brush: 1.4, rim: 0.9 },
  bark: { ...painterlyPresets.wood, color: '#a27c62' },
  foliage: { ...painterlyPresets.foliage, color: '#ffffff', side: DoubleSide },
  banner: { color: '#ffffff', brush: 0.3, rim: 0.4, brushSpace: 'uv', side: DoubleSide },
  decal: { color: '#f08fb6', brush: 0.2, rim: 0, alphaTest: 0.5, brushSpace: 'uv' },
  water: { color: '#dff1ff', brush: 0.6, rim: 1.2, brushSpace: 'uv', side: DoubleSide },
};

/** Decorative-only surfaces hidden in the graybox physics view. */
const DECOR = new Set(['foliage', 'banner', 'decal', 'water']);

export interface LevelTextures {
  leaf: Texture;
  banner?: Texture;
  decal?: Texture;
}

export async function loadLevelTextures(baseUrl: string): Promise<{ banner: Texture; decal: Texture }> {
  const loader = new TextureLoader();
  const [banner, decal] = await Promise.all([loader.loadAsync(baseUrl + 'textures/banner.png'), loader.loadAsync(baseUrl + 'textures/paw_decal.png')]);
  banner.colorSpace = decal.colorSpace = SRGBColorSpace;
  return { banner, decal };
}

export function applyLevelMaterials(root: Object3D, painterly: boolean, tex: LevelTextures | null): void {
  const mats = new Map<string, Material>();
  const make = (surface: string): Material => {
    if (!painterly) return createGrayboxMaterial(surfaceColors[surface] ?? surfaceColors.concrete);
    const o = painterlySurfaces[surface] ?? painterlySurfaces.concrete;
    const map = surface === 'foliage' ? tex?.leaf : surface === 'banner' ? tex?.banner : surface === 'decal' ? tex?.decal : undefined;
    const m = createPainterlyMaterial({ ...o, map: map ?? null });
    if (surface === 'water') {
      m.transparent = true;
      m.opacity = 0.7;
      m.depthWrite = false;
    }
    if (surface === 'decal') {
      m.polygonOffset = true;
      m.polygonOffsetFactor = -2;
    }
    return m;
  };
  root.traverse((o: Object3D) => {
    if (!(o instanceof Mesh)) return;
    const surface = (o.userData.surface as string) ?? 'concrete';
    if (!painterly && DECOR.has(surface)) {
      o.visible = false;
      return;
    }
    if (!mats.has(surface)) mats.set(surface, make(surface));
    o.material = mats.get(surface)!;
    const flat = surface === 'decal' || surface === 'water';
    o.receiveShadow = surface !== 'water';
    o.castShadow = !flat && surface !== 'banner';
  });
}
