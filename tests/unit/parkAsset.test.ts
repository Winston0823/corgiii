/** P6 park asset fixture: render GLB is merged per surface, collision sidecar is complete. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { surfaceProfiles } from '../../src/config/physics';

const file = (p: string) => readFileSync(fileURLToPath(new URL(`../../public/assets/levels/${p}`, import.meta.url)));
const glb = file('park.glb');
const gltf = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8'));
const col = JSON.parse(file('park.collision.json').toString('utf8'));

describe('park asset', () => {
  it('render GLB: one VIS_ mesh per surface (draw-call budget), no collision or rail guides', () => {
    const names: string[] = gltf.nodes.map((n: { name: string }) => n.name);
    const meshes = gltf.nodes.filter((n: { mesh?: number }) => n.mesh !== undefined);
    expect(names.filter((n) => n.startsWith('COL_') || n.startsWith('RAIL_'))).toEqual([]);
    expect(meshes.length).toBeLessThanOrEqual(20);
    const surfaces = meshes.map((n: { extras?: { surface?: string } }) => n.extras?.surface);
    expect(new Set(surfaces).size).toBe(surfaces.length);
    for (const s of ['deckTile', 'poolPaint', 'foliage', 'banner', 'decal', 'courseTop', 'courseEdge']) expect(surfaces).toContain(s);
  });

  it('collision sidecar: known surfaces, spawns, rails, a complete course', () => {
    for (const m of col.meshes) expect(Object.keys(surfaceProfiles), m.id).toContain(m.surface);
    const ids = col.spawns.map((s: { id: string }) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe('plaza');
    expect(col.rails.length).toBeGreaterThanOrEqual(8);
    const course = col.courses[0];
    expect(course.checkpoints.map((c: { order: number }) => c.order)).toEqual([0, 1, 2, 3, 4]);
    expect(course.parTimes.gold).toBeLessThan(course.parTimes.silver);
    expect(col.resetBelowY).toBeLessThan(-2.2); // below the pool floor
  });
});
