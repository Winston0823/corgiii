import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { labData } from '../helpers/sim';

/** Minimal GLB JSON-chunk reader (no three.js loader needed in Node). */
function readGlbJson(path: string) {
  const buf = readFileSync(path);
  expect(buf.readUInt32LE(0)).toBe(0x46546c67); // 'glTF'
  const len = buf.readUInt32LE(12);
  expect(buf.readUInt32LE(16)).toBe(0x4e4f534a); // 'JSON'
  return JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
}

describe('Blender lab export (fixture: axis conversion, scale, naming)', () => {
  const glb = readGlbJson(fileURLToPath(new URL('../../public/assets/levels/lab.glb', import.meta.url)));
  const col = labData();

  it('every COL_ proxy has a VIS_ mesh with matching bounds in metres, Y-up', () => {
    for (const m of col.meshes) {
      const node = glb.nodes.find((n: { name: string }) => n.name === 'VIS_' + m.id);
      expect(node, m.id).toBeTruthy();
      expect(node.rotation ?? [0, 0, 0, 1]).toEqual([0, 0, 0, 1]);
      expect(node.scale ?? [1, 1, 1]).toEqual([1, 1, 1]);
      const t = node.translation ?? [0, 0, 0];
      const acc = glb.accessors[glb.meshes[node.mesh].primitives[0].attributes.POSITION];
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < m.positions.length; i += 3)
        for (let k = 0; k < 3; k++) {
          mn[k] = Math.min(mn[k], m.positions[i + k]);
          mx[k] = Math.max(mx[k], m.positions[i + k]);
        }
      for (let k = 0; k < 3; k++) {
        expect(acc.min[k] + t[k]).toBeCloseTo(mn[k], 3);
        expect(acc.max[k] + t[k]).toBeCloseTo(mx[k], 3);
      }
    }
  });

  it('quarter pipe is 2 m tall at z 30..32 (runtime +Z forward)', () => {
    const q = col.meshes.find((m) => m.id === 'quarter_r2')!;
    const ys = q.positions.filter((_, i) => i % 3 === 1);
    const zs = q.positions.filter((_, i) => i % 3 === 2);
    expect(Math.max(...ys)).toBeCloseTo(2.0, 3);
    expect(Math.min(...zs)).toBeCloseTo(30.0, 3);
  });

  it('has spawn markers in GLB and JSON', () => {
    const names = glb.nodes.map((n: { name: string }) => n.name);
    for (const s of col.spawns) expect(names).toContain('SPAWN_' + s.id);
  });
});
