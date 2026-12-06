import { Color, MeshStandardMaterial } from 'three';

/**
 * Graybox physics-lab material: lit MeshStandardMaterial extended (onBeforeCompile,
 * with a program cache key) with a world-space metre grid so speed and scale read
 * clearly. World-space is stable under camera motion (no swimming). Not final art.
 */
export function createGrayboxMaterial(base: string, line = '#2a2c35'): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: new Color(base), roughness: 0.92, metalness: 0 });
  const lineColor = new Color(line);
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uGridColor = { value: lineColor };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGridWorld;\nvarying vec3 vGridNormal;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvGridWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvGridNormal = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGridWorld;\nvarying vec3 vGridNormal;\nuniform vec3 uGridColor;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 p = vGridWorld;
          vec3 w = fwidth(p) * 1.2;
          vec3 g1 = smoothstep(vec3(0.0), w, abs(fract(p - 0.5) - 0.5));
          vec3 g5 = smoothstep(vec3(0.0), w * 2.0, abs(fract(p / 5.0 - 0.5) - 0.5) * 5.0);
          // ignore the axis along the surface normal (constant there, would read as a line)
          vec3 axisW = 1.0 - smoothstep(0.6, 0.9, abs(normalize(vGridNormal)));
          vec3 a1 = (1.0 - g1) * axisW;
          vec3 a5 = (1.0 - g5) * axisW;
          float l1 = max(max(a1.x, a1.y), a1.z);
          float l5 = max(max(a5.x, a5.y), a5.z);
          diffuseColor.rgb = mix(diffuseColor.rgb, uGridColor, clamp(l1 * 0.18 + l5 * 0.35, 0.0, 1.0));
        }`,
      );
  };
  m.customProgramCacheKey = () => 'graybox-grid-v2';
  return m;
}

/** Placeholder palette per surface type (proposed UI palette from spec §11). */
export const surfaceColors: Record<string, string> = {
  concrete: '#c9c4ba',
  painted: '#b9a6d6',
  wood: '#d8b48a',
  metal: '#9aa3ad',
  grass: '#8fbf7a',
};
