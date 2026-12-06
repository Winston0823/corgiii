import {
  Color, MeshToonMaterial, ShaderChunk, type Side, type Texture, Vector2, type WebGLProgramParametersWithUniforms,
} from 'three';

/**
 * Painterly surface material (spec §9): a minimal, version-tested extension of three.js
 * MeshToonMaterial via onBeforeCompile + program cache key, so native shadows, skinning,
 * instancing, fog, colour management and tone mapping keep working.
 *
 * Changes vs. stock toon lighting:
 *  - Direct light: soft wrap ramp u = clamp((N·L + wrap) / (1 + wrap)), smoothed, mapped
 *    through an artist palette shadow -> mid -> lit (warm light, lavender-blue shadow).
 *  - Shadow-map visibility no longer multiplies light toward black: it slides u toward the
 *    shadow end of the ramp, so shadowed areas keep the painted shadow colour and ambient
 *    is not double-darkened.
 *  - Brushwork: hand-painted-style stroke texture sampled in world space (tri-planar) for
 *    static scenery or in UV space for skinned/animated meshes. Never screen space, so it
 *    does not swim with the camera. Large soft value patches + sparse small strokes.
 *  - Gentle coloured rim light from view angle, stronger on the side away from the sun.
 *  - Optional baked cavity from vertex colours (Blender bake) darkens toward the shadow tint.
 */

/** Global look shared by every painterly material (artist controls, spec §9). */
export const painterlyGlobals = {
  uShadowTint: { value: new Color('#7d79b8') },
  uMidTint: { value: new Color('#e7c9d8') },
  uLitTint: { value: new Color('#fff1d8') },
  uWrap: { value: 0.45 },
  uRamp: { value: new Vector2(0.18, 0.78) }, // smoothstep window of the ramp
  uShadowStrength: { value: 0.85 }, // how far shadow-map visibility pulls toward the shadow end
  uRimColor: { value: new Color('#ffd9ec') },
  uRimStrength: { value: 0.35 },
  uRimPower: { value: 3.0 },
  uBrushMap: { value: null as Texture | null },
  uBrushScale: { value: 0.55 }, // world: strokes per metre; uv: repeats per UV unit * 4
  uBrushStrength: { value: 0.18 },
  uPatchStrength: { value: 0.17 },
  uPatchWarm: { value: new Color('#ffd7a8') },
  uPatchCool: { value: new Color('#b9b6f0') },
  uSaturation: { value: 1.06 },
  uCavityStrength: { value: 0.55 },
};

export interface PainterlyOptions {
  color: string | Color;
  /** Brush in world space (static scenery) or UV space (moving/skinned meshes). */
  brushSpace?: 'world' | 'uv';
  /** Per-material multiplier of the global brush strength. */
  brush?: number;
  rim?: number;
  map?: Texture | null;
  alphaTest?: number;
  /** Use vertex colour as baked cavity/AO (Blender bake). */
  cavity?: boolean;
  /** Restrained soft specular for metal (0 = matte). */
  spec?: number;
  side?: Side;
}

let compileCount = 0;
/** For tests/diagnostics: number of distinct painterly programs compiled. */
export const painterlyCompileCount = () => compileCount;

export function createPainterlyMaterial(o: PainterlyOptions): MeshToonMaterial {
  const m = new MeshToonMaterial({ color: new Color(o.color), map: o.map ?? null, alphaTest: o.alphaTest ?? 0 });
  if (o.side !== undefined) m.side = o.side;
  // Baked cavity lives in vertex colours; we apply it ourselves (see BRUSH_FRAGMENT).
  if (o.cavity) m.vertexColors = true;
  const space = o.brushSpace ?? 'world';
  const local = {
    uBrushMul: { value: o.brush ?? 1 },
    uRimMul: { value: o.rim ?? 1 },
    uSpec: { value: o.spec ?? 0 },
  };
  m.userData.painterly = { space, local };
  m.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    compileCount++;
    Object.assign(shader.uniforms, painterlyGlobals, local);
    const defs = `#define PAINTERLY\n#define BRUSH_${space.toUpperCase()}\n${o.cavity ? '#define PAINTERLY_CAVITY\n' : ''}`;
    shader.vertexShader = defs + shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPWorld;\nvarying vec3 vPWorldNormal;\nvarying vec2 vPUv;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        {
          vec4 pw = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            pw = instanceMatrix * pw;
          #endif
          vPWorld = ( modelMatrix * pw ).xyz;
          vec3 pn = objectNormal;
          #ifdef USE_INSTANCING
            pn = mat3( instanceMatrix ) * pn;
          #endif
          vPWorldNormal = normalize( mat3( modelMatrix ) * pn );
          #ifdef USE_UV
            vPUv = uv;
          #else
            vPUv = vec2( 0.0 );
          #endif
        }`,
      );
    shader.fragmentShader = defs + shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <lights_toon_pars_fragment>', LIGHTS_PARS)
      .replace('#include <color_fragment>', `${o.cavity ? '' : '#include <color_fragment>'}\n${BRUSH_FRAGMENT}`)
      .replace(
        '#include <lights_fragment_begin>',
        ShaderChunk.lights_fragment_begin
          .replace(
            'getDirectionalLightInfo( directionalLight, directLight );',
            'getDirectionalLightInfo( directionalLight, directLight );\n\t\tpShadowVis = 1.0;',
          )
          .replace(
            'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap',
            'pShadowVis = ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap',
          ),
      )
      .replace('#include <opaque_fragment>', `${RIM_FRAGMENT}\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `painterly-v1-${space}-${o.cavity ? 1 : 0}`;
  return m;
}

const FRAG_PARS = /* glsl */ `
varying vec3 vPWorld;
varying vec3 vPWorldNormal;
varying vec2 vPUv;
uniform vec3 uShadowTint, uMidTint, uLitTint, uRimColor, uPatchWarm, uPatchCool;
uniform float uWrap, uShadowStrength, uRimStrength, uRimPower, uBrushScale, uBrushStrength;
uniform float uPatchStrength, uSaturation, uCavityStrength, uBrushMul, uRimMul, uSpec;
uniform vec2 uRamp;
uniform sampler2D uBrushMap;
float pShadowVis = 1.0;
float pLitAmount = 0.0;

vec3 brushSample( vec2 uv ) { return texture2D( uBrushMap, uv ).rgb; }

vec3 brushTriplanar( vec3 p, vec3 n ) {
  vec3 w = pow( abs( n ), vec3( 4.0 ) );
  w /= ( w.x + w.y + w.z + 1e-5 );
  return brushSample( p.zy ) * w.x + brushSample( p.xz ) * w.y + brushSample( p.xy ) * w.z;
}

vec3 saturateColor( vec3 c, float s ) {
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  return mix( vec3( l ), c, s );
}
`;

const LIGHTS_PARS = /* glsl */ `
varying vec3 vViewPosition;
struct ToonMaterial { vec3 diffuseColor; };

vec3 painterlyRamp( float u ) {
  return u < 0.5 ? mix( uShadowTint, uMidTint, u * 2.0 ) : mix( uMidTint, uLitTint, ( u - 0.5 ) * 2.0 );
}

void RE_Direct_Toon( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
  float ndl = dot( geometryNormal, directLight.direction );
  float u = clamp( ( ndl + uWrap ) / ( 1.0 + uWrap ), 0.0, 1.0 );
  u = smoothstep( uRamp.x, uRamp.y, u );
  // Shadow slides toward the painted shadow colour instead of multiplying to black.
  u *= mix( 1.0, pShadowVis, uShadowStrength );
  pLitAmount = max( pLitAmount, u );
  vec3 irradiance = painterlyRamp( u ) * directLight.color;
  reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
  // Restrained soft highlight (metal trucks); concrete/fur stay matte (uSpec = 0).
  if ( uSpec > 0.0 ) {
    vec3 h = normalize( directLight.direction + geometryViewDir );
    float s = pow( max( dot( geometryNormal, h ), 0.0 ), 24.0 ) * uSpec * pShadowVis;
    reflectedLight.directSpecular += directLight.color * uLitTint * s * 0.25;
  }
}

void RE_IndirectDiffuse_Toon( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
  reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}

#define RE_Direct RE_Direct_Toon
#define RE_IndirectDiffuse RE_IndirectDiffuse_Toon
`;

const BRUSH_FRAGMENT = /* glsl */ `
{
  #ifdef BRUSH_UV
    vec3 b = brushSample( vPUv * uBrushScale * 4.0 );
    vec3 bLarge = brushSample( vPUv * uBrushScale * 0.6 );
  #else
    vec3 b = brushTriplanar( vPWorld * uBrushScale, vPWorldNormal );
    vec3 bLarge = brushTriplanar( vPWorld * uBrushScale * 0.12, vPWorldNormal );
  #endif
  float strokes = ( b.r - 0.5 ) * 2.0;
  float valuePatch = ( bLarge.g - 0.5 ) * 2.0;
  // Large-scale value/temperature patches, then sparse small strokes (low intensity).
  diffuseColor.rgb *= 1.0 + valuePatch * uPatchStrength;
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * ( valuePatch > 0.0 ? uPatchWarm : uPatchCool ) * 1.15, abs( valuePatch ) * uPatchStrength );
  diffuseColor.rgb *= 1.0 + strokes * uBrushStrength * uBrushMul;
  #if defined( PAINTERLY_CAVITY ) && defined( USE_COLOR )
    // vertex colour holds the baked cavity: darken toward the shadow tint, not black
    float cav = clamp( 1.0 - dot( vColor.rgb, vec3( 0.3333 ) ), 0.0, 1.0 );
    diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * uShadowTint * 1.2, cav * uCavityStrength );
  #endif
  diffuseColor.rgb = saturateColor( diffuseColor.rgb, uSaturation );
}
`;

const RIM_FRAGMENT = /* glsl */ `
{
  vec3 vdir = normalize( vViewPosition );
  float fres = pow( 1.0 - clamp( dot( normal, vdir ), 0.0, 1.0 ), uRimPower );
  // Stronger where the sun does not reach (back-lit painterly edge), gentle overall.
  float rim = fres * uRimStrength * uRimMul * ( 0.45 + 0.55 * ( 1.0 - pLitAmount ) );
  outgoingLight += uRimColor * rim * 0.6;
}
`;

/** Material presets (spec §9): stone, painted concrete, wood, metal, fur, foliage. */
export const painterlyPresets = {
  stone: { color: '#d8c8b8', brush: 1.3, rim: 0.8, cavity: true },
  stoneFlat: { color: '#e6d8c6', brush: 1.1, rim: 0.5 },
  paintedConcrete: { color: '#c9b4e3', brush: 1.0, rim: 0.7 },
  paintedPink: { color: '#e889b0', brush: 0.9, rim: 1.0 },
  wood: { color: '#d9a877', brush: 1.2, rim: 0.7 },
  metal: { color: '#b9c0cc', brush: 0.4, rim: 1.2, spec: 0.8 },
  fur: { color: '#e3a35e', brush: 0.6, rim: 1.4, brushSpace: 'uv' as const },
  furCream: { color: '#f7efe2', brush: 0.5, rim: 1.4, brushSpace: 'uv' as const },
  foliage: { color: '#ffffff', brush: 0.4, rim: 0.6, alphaTest: 0.5 },
  grass: { color: '#a5c98a', brush: 1.1, rim: 0.4 },
} satisfies Record<string, PainterlyOptions>;
export type PainterlyPreset = keyof typeof painterlyPresets;
