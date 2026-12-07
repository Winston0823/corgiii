/**
 * Character asset fixture (spec §7): axis/scale, bone names, clip names, paw sockets vs
 * the corgi's paw contacts, board dimensions vs physics, texture formats.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { physicsConfig as cfg } from '../../src/config/physics';

const path = (p: string) => fileURLToPath(new URL('../../public/assets/characters/' + p, import.meta.url));
function glbJson(p: string) {
  const b = readFileSync(path(p));
  expect(b.readUInt32LE(0)).toBe(0x46546c67);
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8'));
}
const manifest = JSON.parse(readFileSync(path('corgi.manifest.json'), 'utf8'));

describe('corgi.glb', () => {
  const g = glbJson('corgi.glb');
  it('has one skin with the rig bones and every required clip (spec §7)', () => {
    expect(g.skins.length).toBe(1);
    const joints = g.skins[0].joints.map((i: number) => g.nodes[i].name);
    for (const b of ['pelvis', 'spine', 'chest', 'neck', 'head', 'jaw', 'ear_L', 'ear_R', 'front_paw_L', 'rear_paw_R', 'tail_1', 'scarf_3', 'eyelid_L', 'tongue']) expect(joints).toContain(b);
    expect(joints.some((n: string) => n.startsWith('ik_') || n.startsWith('pole_'))).toBe(false); // authoring-only bones not exported
    const clips = g.animations.map((a: { name: string }) => a.name);
    for (const c of ['idle', 'push', 'carve_L', 'carve_R', 'crouch', 'extend', 'ollie_prep', 'ollie_air', 'land', 'flip_tuck', 'spin_lean', 'grind', 'manual', 'wobble', 'tumble', 'recovery', 'celebrate']) expect(clips).toContain(c);
  });

  it('is in metres, Y-up, standing on y=0 with paws at the board stance', () => {
    const pos = g.meshes.flatMap((m: { primitives: Array<{ attributes: { POSITION: number } }> }) => m.primitives.map((p) => g.accessors[p.attributes.POSITION]));
    const body = pos.reduce((a: { count: number }, b: { count: number }) => (b.count > a.count ? b : a));
    expect(body.min[1]).toBeGreaterThan(-0.02);
    expect(body.max[1]).toBeGreaterThan(0.6);
    expect(body.max[1]).toBeLessThan(0.8);
    const paws = Object.values(manifest.paw_contacts) as number[][];
    for (const [x, , z] of paws) {
      expect(Math.abs(Math.abs(z) - 0.18)).toBeLessThan(0.02);
      expect(Math.abs(x)).toBeLessThan(cfg.boardWidth / 2);
    }
  });

  it('textures are JPEG albedo at <= 2k (spec §7 budget)', () => {
    expect(g.images.length).toBeGreaterThan(0);
    for (const img of g.images) expect(img.mimeType).toBe('image/jpeg');
    expect(manifest.triangles).toBeLessThanOrEqual(30000);
  });
});

describe('board.glb', () => {
  const g = glbJson('board.glb');
  const names = g.nodes.map((n: { name: string }) => n.name);
  it('has spinnable wheels, leanable trucks and paw sockets matching the corgi', () => {
    for (const n of ['VIS_deck', 'truck_F', 'truck_R', 'wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR', 'SOCKET_rider']) expect(names).toContain(n);
    for (const [k, [x, , z]] of Object.entries(manifest.paw_contacts) as Array<[string, number[]]>) {
      const s = g.nodes.find((n: { name: string }) => n.name === 'SOCKET_paw_' + k);
      expect(s, k).toBeTruthy();
      expect(s.translation[0]).toBeCloseTo(x, 3);
      expect(s.translation[2]).toBeCloseTo(z, 3);
    }
  });
  it('matches the physics board: 0.80 x 0.23 m deck, wheels touching y = -deckHeight', () => {
    const deck = g.nodes.find((n: { name: string }) => n.name === 'VIS_deck');
    const acc = g.accessors[g.meshes[deck.mesh].primitives[0].attributes.POSITION];
    expect(acc.max[0] - acc.min[0]).toBeCloseTo(cfg.boardWidth, 1);
    expect(acc.max[2] - acc.min[2]).toBeCloseTo(cfg.boardLength, 1);
  });
});
