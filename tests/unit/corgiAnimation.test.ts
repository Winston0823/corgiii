/**
 * Animation quality gate for corgi.glb, read straight from the exported binary:
 *  - every channel targets a skeleton joint, and no node name is duplicated (three.js binds
 *    tracks by name: a mesh sharing a bone's name stole the tongue's tracks in game);
 *  - looping clips close (first key == last key), so cycles have no pop at the seam;
 *  - no frame-to-frame rotation jump > 25 deg (no snapping), no bone translating more than
 *    0.15 m from rest (nothing "flies off"), scales within the expression range, no NaN.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const buf = readFileSync(fileURLToPath(new URL('../../public/assets/characters/corgi.glb', import.meta.url)));
const jsonLen = buf.readUInt32LE(12);
const g = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
const binStart = 20 + jsonLen + 8;

function read(accIndex: number): { data: Float32Array; size: number } {
  const acc = g.accessors[accIndex];
  const view = g.bufferViews[acc.bufferView];
  const size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[acc.type as 'SCALAR' | 'VEC3' | 'VEC4'];
  expect(acc.componentType).toBe(5126);
  const off = binStart + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = view.byteStride ? view.byteStride / 4 : size;
  const out = new Float32Array(acc.count * size);
  for (let i = 0; i < acc.count; i++) for (let k = 0; k < size; k++) out[i * size + k] = buf.readFloatLE(off + (i * stride + k) * 4);
  return { data: out, size };
}

const LOOPS = ['idle', 'crouch', 'extend', 'carve_L', 'carve_R', 'ollie_prep', 'ollie_air', 'flip_tuck', 'spin_lean', 'grind', 'manual', 'wobble', 'blink', 'pant'];
const joints = new Set<number>(g.skins[0].joints);

describe('corgi animation quality', () => {
  it('node names are unique and every channel targets a joint', () => {
    const seen = new Map<string, number>();
    for (const n of g.nodes) seen.set(n.name, (seen.get(n.name) ?? 0) + 1);
    expect([...seen].filter(([, c]) => c > 1)).toEqual([]);
    for (const a of g.animations) for (const ch of a.channels) expect(joints.has(ch.target.node), `${a.name} -> ${g.nodes[ch.target.node].name}`).toBe(true);
  });

  it('meshes attached to bones pivot at their bone', () => {
    // A bone-parented mesh whose origin sits far from its bone swings around that far point
    // whenever the bone scales (the tongue "flew out of the mouth"). Bones that are scaled by
    // clips or at runtime (tongue, eyelids) must carry meshes pivoting within 6 cm; rigid
    // props (goggles, satchel) only need to sit on the body (< 0.3 m).
    const scaled = new Set<number>();
    for (const a of g.animations) for (const ch of a.channels) if (ch.target.path === 'scale') {
      const v = read(a.samplers[ch.sampler].output).data;
      if (Math.max(...v) - Math.min(...v) > 0.01) scaled.add(ch.target.node);
    }
    for (const name of ['tongue', 'eyelid_L', 'eyelid_R']) scaled.add(g.nodes.findIndex((n: { name: string }) => n.name === name));
    for (const j of joints) {
      for (const c of g.nodes[j].children ?? []) {
        const n = g.nodes[c];
        if (n.mesh === undefined) continue;
        const t = n.translation ?? [0, 0, 0];
        const d = Math.hypot(t[0], t[1], t[2]);
        expect(d, `${n.name} under ${g.nodes[j].name}`).toBeLessThan(scaled.has(j) ? 0.06 : 0.3);
      }
    }
  });

  for (const anim of g.animations as Array<{ name: string; channels: Array<{ sampler: number; target: { node: number; path: string } }>; samplers: Array<{ input: number; output: number }> }>) {
    it(`clip "${anim.name}" is clean`, () => {
      let worstRot = 0, worstMove = 0, worstSeam = 0;
      for (const ch of anim.channels) {
        const s = anim.samplers[ch.sampler];
        const t = read(s.input).data;
        const { data: v, size } = read(s.output);
        const node = g.nodes[ch.target.node];
        for (let i = 1; i < t.length; i++) expect(t[i]).toBeGreaterThan(t[i - 1]);
        for (const x of v) expect(Number.isFinite(x)).toBe(true);
        const n = t.length;
        if (ch.target.path === 'rotation') {
          for (let i = 1; i < n; i++) {
            const dot = Math.abs(v[i * 4] * v[(i - 1) * 4] + v[i * 4 + 1] * v[(i - 1) * 4 + 1] + v[i * 4 + 2] * v[(i - 1) * 4 + 2] + v[i * 4 + 3] * v[(i - 1) * 4 + 3]);
            worstRot = Math.max(worstRot, (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI);
          }
        }
        if (ch.target.path === 'translation') {
          const rest = node.translation ?? [0, 0, 0];
          for (let i = 0; i < n; i++) worstMove = Math.max(worstMove, Math.hypot(v[i * 3] - rest[0], v[i * 3 + 1] - rest[1], v[i * 3 + 2] - rest[2]));
        }
        if (ch.target.path === 'scale') for (const x of v) expect(x).toBeGreaterThanOrEqual(0.04), expect(x).toBeLessThanOrEqual(1.35);
        if (LOOPS.includes(anim.name)) {
          let d = 0;
          for (let k = 0; k < size; k++) d = Math.max(d, Math.abs(v[k] - v[(n - 1) * size + k]));
          if (ch.target.path === 'rotation') {
            const dot = Math.abs(v[0] * v[(n - 1) * 4] + v[1] * v[(n - 1) * 4 + 1] + v[2] * v[(n - 1) * 4 + 2] + v[3] * v[(n - 1) * 4 + 3]);
            d = 1 - Math.min(1, dot);
          }
          worstSeam = Math.max(worstSeam, d);
        }
      }
      expect(worstRot, 'max rotation step (deg)').toBeLessThan(25);
      expect(worstMove, 'max bone travel from rest (m)').toBeLessThan(0.15);
      if (LOOPS.includes(anim.name)) expect(worstSeam, 'loop seam').toBeLessThan(1e-3);
      console.log(`[anim] ${anim.name.padEnd(11)} max step ${worstRot.toFixed(1)} deg, max travel ${worstMove.toFixed(3)} m${LOOPS.includes(anim.name) ? `, seam ${worstSeam.toExponential(1)}` : ''}`);
    });
  }
});
