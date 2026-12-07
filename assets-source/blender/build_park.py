"""
Corgi Skate — "Blossom Gardens" skatepark (spec §8, P6). Original fantasy-garden park after the
hero concept: pastel pool and bowls, stone arches and an aqueduct, blossoms, banners, floating
islands and distant waterfalls. Free skating first; the "Sky Garden" platform course is optional.

Zones (runtime coords: metres, Y-up, +Z forward from the plaza spawn):
  plaza (0,0) spawn/rest · north: pool (0,22), mini bowl (-26,22), mini ramp (26,22)
  south street: funbox, flat bar, manual pad, ledge, 4-stair with handrails, kicker
  west: terrace (4 m) with push-up ramp and a snake run back down · east: Sky Garden course
Conventions: VIS_ render (joined per surface at the end), COL_ collision (sidecar JSON),
RAIL_ guides, SPAWN_ / CHECKPOINT_ markers, custom props `surface`.

Run: .venv-blender/bin/python assets-source/blender/build_park.py
Out: public/assets/levels/park.glb, park.collision.json; assets-source/blender/park.blend
"""
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
import bmesh  # noqa: E402
from mathutils import Vector, noise  # noqa: E402

import build_lab as lab  # noqa: E402  (helpers: Builder, profiles, tube, rails, spawns, export)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_GLB = os.path.join(ROOT, "public", "assets", "levels", "park.glb")
OUT_COL = os.path.join(ROOT, "public", "assets", "levels", "park.collision.json")
OUT_BLEND = os.path.join(ROOT, "assets-source", "blender", "park.blend")
rng = random.Random(1206)

POOL_C, POOL_HX, POOL_HZ, POOL_RC = (0.0, 22.0), 9.0, 6.0, 3.4
POOL_DECK = (-12.0, 12.0, 12.0, 32.0)  # x0, x1, z0, z1
BOWL_C, BOWL_HALF = (-26.0, 22.0), 8.0
PAVED = [(-36.0, 36.0, -40.0, 34.0), (36.0, 58.0, -42.0, 22.0)]  # plaza + course apron
HOLES = [POOL_DECK, (BOWL_C[0] - BOWL_HALF, BOWL_C[0] + BOWL_HALF, BOWL_C[1] - BOWL_HALF, BOWL_C[1] + BOWL_HALF)]


# --------------------------------------------------------------------------- geometry helpers
def rounded_rect(cx, cz, hx, hz, rc, n):
    """n points evenly spaced by arc length around a rounded rectangle, with outward normals."""
    sx, sz = hx - rc, hz - rc
    segs = []  # (kind, data, length)
    corners = [((sx, sz), 0), ((-sx, sz), 90), ((-sx, -sz), 180), ((sx, -sz), 270)]
    straights = [((sx + rc, -sz), (sx + rc, sz)), ((sx, sz + rc), (-sx, sz + rc)), ((-sx - rc, sz), (-sx - rc, -sz)), ((-sx, -sz - rc), (sx, -sz - rc))]
    for i in range(4):
        a, b = straights[i]
        segs.append(("line", (a, b), math.dist(a, b)))
        c, a0 = corners[i]
        segs.append(("arc", (c, a0), rc * math.pi / 2))
    total = sum(s[2] for s in segs)
    pts = []
    for k in range(n):
        d = total * k / n
        for kind, data, length in segs:
            if d <= length + 1e-9:
                if kind == "line":
                    (ax, az), (bx, bz) = data
                    t = d / length if length else 0
                    x, z = ax + (bx - ax) * t, az + (bz - az) * t
                    nx, nz = (bz - az), -(bx - ax)
                    ln = math.hypot(nx, nz)
                    nx, nz = nx / ln, nz / ln
                else:
                    (ccx, ccz), a0 = data
                    ang = math.radians(a0) + d / rc
                    nx, nz = math.cos(ang), math.sin(ang)
                    x, z = ccx + rc * nx, ccz + rc * nz
                pts.append((cx + x, cz + z, nx, nz))
                break
            d -= length
    return pts


def rect_hit(cx, cz, dx, dz, x0, x1, z0, z1):
    """Where the ray from (cx,cz) along (dx,dz) leaves the rectangle."""
    ts = []
    for v, lo, hi, c in ((dx, x0, x1, cx), (dz, z0, z1, cz)):
        if abs(v) > 1e-9:
            ts.append(((hi if v > 0 else lo) - c) / v)
    t = min(ts)
    return cx + dx * t, cz + dz * t


def pool(b):
    """Rounded-rectangle pool: lip, short vertical extension, 2.4 m transitions to 80 deg,
    flat bottom; paved deck out to the rectangular hole in the ground; metal coping."""
    cx, cz = POOL_C
    R, ang, depth = 2.4, 80.0, 2.2
    ext = depth - R * (1 - math.cos(math.radians(ang)))
    n = 96
    lip = rounded_rect(cx, cz, POOL_HX, POOL_HZ, POOL_RC, n)
    prof = [(0.0, 0.0), (0.0, -ext)]
    for i in range(1, 15):
        phi = math.radians(ang * (1 - i / 14))
        prof.append((R * math.sin(math.radians(ang)) - R * math.sin(phi), -depth + R * (1 - math.cos(phi))))
    verts, faces = [], []
    rings = []
    for off, y in prof:
        ring = []
        for (x, z, nx, nz) in lip:
            ring.append(len(verts))
            verts.append((x - nx * off, y, z - nz * off))
        rings.append(ring)
    for r0, r1 in zip(rings, rings[1:]):
        for k in range(n):
            faces.append((r0[k], r0[(k + 1) % n], r1[(k + 1) % n], r1[k]))
    centre = len(verts)
    verts.append((cx, -depth, cz))
    last = rings[-1]
    for k in range(n):
        faces.append((last[k], last[(k + 1) % n], centre))
    # Deck from the lip out to the rectangular hole boundary.
    outer = []
    for (x, z, nx, nz) in lip:
        dx, dz = x - cx, z - cz
        ln = math.hypot(dx, dz)
        ox, oz = rect_hit(cx, cz, dx / ln, dz / ln, *POOL_DECK)
        outer.append(len(verts))
        verts.append((ox, 0.0, oz))
    for k in range(n):
        faces.append((outer[k], outer[(k + 1) % n], rings[0][(k + 1) % n], rings[0][k]))
    # Split into two surfaces: painted bowl and paved deck (render), one collider each.
    faces = [tuple(reversed(f)) for f in faces]  # wound so normals face the open side (into the pool, up on the deck)
    bowl_faces = faces[: len(faces) - n]
    deck_faces = faces[len(faces) - n:]
    b.mesh("pool", verts, bowl_faces, "poolPaint")
    b.mesh("pool_deck", verts, deck_faces, "deckTile")
    # Coping: closed metal tube just at the lip (3 mm proud), also a grind rail.
    cop = [(x, -0.022, z) for (x, z, _, _) in lip] + [(lip[0][0], -0.022, lip[0][1])]
    lab.tube(b, "rail_coping_pool", cop, 0.025, "metal")
    return lab.add_rail_guide("rail_coping_pool", "rail", cop, 0.025, "metal")


def catmull(points, step):
    """Resample a 3D polyline with a Catmull-Rom spline every ~step metres."""
    P = [Vector(p) for p in points]
    P = [P[0] * 2 - P[1]] + P + [P[-1] * 2 - P[-2]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        n = max(2, int((p2 - p1).length / step))
        for k in range(n):
            t = k / n
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(P[-2])
    for v in out:
        v.y = max(v.y, 0.0)
    return out


def snake_run(b, path, width=3.4, wall=1.35, R=1.3, ang=72.0, rim=0.9, taper=7.0):
    """U-channel swept along a descending path; rims and skirts down to the ground so it reads
    as an earth-and-concrete berm. Walls taper to nothing at the bottom end."""
    pts = catmull(path, 0.5)
    lengths = [0.0]
    for a, c in zip(pts, pts[1:]):
        lengths.append(lengths[-1] + (c - a).length)
    total = lengths[-1]
    half_flat = width / 2 - R * math.sin(math.radians(ang))
    arc_pts = [(R * math.sin(math.radians(ang * (1 - i / 8))), R * (1 - math.cos(math.radians(ang * (1 - i / 8))))) for i in range(9)]
    verts, faces, rows = [], [], []
    up = Vector((0, 1, 0))
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        lat = up.cross(t).normalized()
        u = t.cross(lat).normalized()
        f = max(0.0, min(1.0, (total - lengths[i]) / taper))
        h_arc_top = R * (1 - math.cos(math.radians(ang)))
        wall_h = max(h_arc_top, wall) * f
        prof = [(-(width / 2 + rim), wall_h), (-(width / 2 + 0.05), wall_h)]
        prof += [(-(half_flat + a), h * f) for a, h in arc_pts]
        prof += [(half_flat + a, h * f) for a, h in reversed(arc_pts)]
        prof += [(width / 2 + 0.05, wall_h), (width / 2 + rim, wall_h)]
        row = []
        for a, h in prof:
            q = p + lat * a + u * h
            row.append(len(verts))
            verts.append((q.x, q.y, q.z))
        rows.append(row)
    m = len(rows[0])
    for r0, r1 in zip(rows, rows[1:]):
        for k in range(m - 1):
            faces.append((r0[k], r1[k], r1[k + 1], r0[k + 1]))
    b.mesh("snake_run", verts, faces, "pinkPaint")
    # Skirts: outer rim edges straight down to the ground.
    sv, sf = [], []
    for side in (0, m - 1):
        col = []
        for r in rows:
            x, y, z = verts[r[side]]
            col.append((len(sv), len(sv) + 1))
            sv += [(x, y, z), (x, 0.0, z)]
        for (a, a0), (c, c0) in zip(col, col[1:]):
            sf.append((a, c, c0, a0) if side == 0 else (a, a0, c0, c))
    b.mesh("snake_skirt", sv, sf, "stone")
    return [(p.x, p.y, p.z) for p in pts[:: max(1, len(pts) // 24)]] + [(pts[-1].x, pts[-1].y, pts[-1].z)]


def frustum(b, name, x0, x1, z0, z1, h, slope_deg, surface):
    """Funbox: flat top rectangle with banks on all four sides."""
    d = h / math.tan(math.radians(slope_deg))
    top = [(x0, h, z0), (x1, h, z0), (x1, h, z1), (x0, h, z1)]
    bot = [(x0 - d, 0, z0 - d), (x1 + d, 0, z0 - d), (x1 + d, 0, z1 + d), (x0 - d, 0, z1 + d)]
    verts = top + bot
    faces = [(0, 3, 2, 1), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    b.mesh(name, verts, faces, surface)


def vis_box(b, name, lo, hi, surface):
    """Render-only box (trims, details): same faces as Builder.box, no collider."""
    x0, y0, z0 = lo
    x1, y1, z1 = hi
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1), (x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)]
    f = [(4, 7, 6, 5), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (0, 3, 2, 1)]
    b.mesh(name, v, f, surface, collide=False)


def cyl_y(b, name, x, z, r, y0, y1, surface, sides=10, collide=True):
    verts = [(x + r * math.cos(2 * math.pi * k / sides), y, z + r * math.sin(2 * math.pi * k / sides)) for y in (y0, y1) for k in range(sides)]
    faces = [(k, (k + 1) % sides, sides + (k + 1) % sides, sides + k) for k in range(sides)] + [tuple(sides + k for k in reversed(range(sides)))]
    b.mesh(name, verts, faces, surface, collide=collide)


def card_cluster(b, name, centre, radius, cards, surface="foliage"):
    """Alpha leaf cards (leaf.png) with UVs and spherical custom normals; render only."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    c0 = Vector(centre)
    for _ in range(cards):
        d = Vector((rng.uniform(-1, 1), rng.uniform(-0.6, 1), rng.uniform(-1, 1)))
        c = c0 + (d.normalized() if d.length > 1e-3 else d) * radius * rng.uniform(0.2, 0.8)
        size = radius * rng.uniform(0.8, 1.15)
        a = rng.uniform(0, math.pi)
        t = Vector((math.cos(a), 0, math.sin(a))) * size / 2
        up = Vector((0, size / 2, 0))
        vs = [bm.verts.new(lab.to_bl(tuple(c + o))) for o in (-t - up, t - up, t + up, -t + up)]
        f = bm.faces.new(vs)
        for loop, (u, v) in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
            loop[uv].uv = (u, v)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    centre_bl = Vector(lab.to_bl(tuple(c0)))
    me.normals_split_custom_set([((me.vertices[l.vertex_index].co - centre_bl) + Vector((0, 0, radius * 0.5))).normalized() for l in me.loops])
    ob = bpy.data.objects.new("VIS_" + name, me)
    ob["surface"] = surface
    bpy.context.scene.collection.objects.link(ob)


def quad(b, name, corners, surface, uvs=((0, 0), (1, 0), (1, 1), (0, 1)), collide=False):
    """Single textured quad (banners, decals, waterfalls)."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([lab.to_bl(c) for c in corners], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name="UVMap")
    for li, (u, v) in zip(range(4), uvs):
        uv.data[li].uv = (u, v)
    ob = bpy.data.objects.new("VIS_" + name, me)
    ob["surface"] = surface
    bpy.context.scene.collection.objects.link(ob)
    return ob


def tree(b, name, x, z, h=4.5, r=1.8):
    cyl_y(b, name + "_trunk", x, z, 0.22, 0.0, h * 0.75, "bark", sides=8)
    for k in range(3):
        a = 2 * math.pi * k / 3 + rng.uniform(0, 1)
        card_cluster(b, f"{name}_crown{k}", (x + math.cos(a) * r * 0.45, h * rng.uniform(0.8, 0.95), z + math.sin(a) * r * 0.45), r, 14)
    card_cluster(b, f"{name}_crown_top", (x, h * 1.05, z), r * 0.9, 12)


def rock(b, name, centre, scale, surface="stone", collide=False, flat_top=False):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
    seed = Vector((rng.random() * 10, rng.random() * 10, rng.random() * 10))
    verts = []
    for v in bm.verts:
        p = v.co * (1 + 0.28 * noise.noise(v.co * 1.4 + seed) + 0.08 * noise.noise(v.co * 4 + seed))
        verts.append((centre[0] + p.x * scale[0], centre[1] + (min(p.z, 0.55) if flat_top else p.z) * scale[1], centre[2] + p.y * scale[2]))
    faces = [tuple(v.index for v in f.verts) for f in bm.faces]
    bm.free()
    b.mesh(name, verts, faces, surface, collide=collide)


def arch(b, name, cx, z, span, pillar_h, thick, depth, surface="stone", collide=True, segs=14):
    """Stone arch spanning along X at depth z (render), with simple pillar colliders."""
    r_in = span / 2
    r_out = r_in + thick
    outline = [(-r_out, 0.0), (-r_in, 0.0), (-r_in, pillar_h)]
    outline += [(-r_in * math.cos(math.pi * i / segs), pillar_h + r_in * math.sin(math.pi * i / segs)) for i in range(1, segs)]
    outline += [(r_in, pillar_h), (r_in, 0.0), (r_out, 0.0), (r_out, pillar_h)]
    outline += [(r_out * math.cos(math.pi * i / segs), pillar_h + r_out * math.sin(math.pi * i / segs)) for i in range(1, segs)]
    outline += [(-r_out, pillar_h)]
    n = len(outline)
    verts = [(cx + x, y, z - depth / 2) for x, y in outline] + [(cx + x, y, z + depth / 2) for x, y in outline]
    faces = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)] + [tuple(range(n)), tuple(n + i for i in reversed(range(n)))]
    b.mesh(name, verts, faces, surface, collide=False)
    if collide:
        for s, x in (("L", cx - (r_in + r_out) / 2), ("R", cx + (r_in + r_out) / 2)):
            b.box(f"{name}_pillar{s}", (x - thick / 2, 0, z - depth / 2), (x + thick / 2, pillar_h + r_in, z + depth / 2), surface)


def ground(b):
    """2 m tiles: paved inside PAVED, grass outside; holes for the pool and the mini bowl."""
    paved_v, paved_f, grass_v, grass_f = [], [], [], []
    for i in range(-30, 30):
        for j in range(-30, 30):
            x0, z0 = i * 2.0, j * 2.0
            x1, z1 = x0 + 2, z0 + 2
            if any(x0 >= h[0] and x1 <= h[1] and z0 >= h[2] and z1 <= h[3] for h in HOLES):
                continue
            inside = any(x0 >= P[0] and x1 <= P[1] and z0 >= P[2] and z1 <= P[3] for P in PAVED)
            V, F = (paved_v, paved_f) if inside else (grass_v, grass_f)
            k = len(V)
            V += [(x0, 0, z0), (x1, 0, z0), (x1, 0, z1), (x0, 0, z1)]
            F.append((k, k + 3, k + 2, k + 1))
    b.mesh("ground_paved", paved_v, paved_f, "deckTile")
    b.mesh("ground_grass", grass_v, grass_f, "grass")


# --------------------------------------------------------------------------- park
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    b = lab.Builder()
    rails, checkpoints, lines = [], [], {}
    ground(b)

    # ---- north: pool, mini bowl, mini ramp
    rails.append(pool(b))
    lab.build_bowl(b, BOWL_C, BOWL_HALF, 1.6, 2.0, 75.0, 20, 56)
    for name, x, fwd in (("miniramp_w", 24.5, (-1.0, 0.0, 0.0)), ("miniramp_e", 27.5, (1.0, 0.0, 0.0))):
        b.extrude(name, lab.frame_facing((x, 0.0, 22.0), fwd), lab.quarter_profile(1.8, 85.0, 1.5, 30), -4.0, 4.0, "pinkPaint")
    lip_b, lip_y = 1.8 * math.sin(math.radians(85.0)), 1.8 * (1 - math.cos(math.radians(85.0)))
    for x in (24.5 - lip_b, 27.5 + lip_b):  # metal coping along each lip (grindable), 3 mm proud
        pts = [(x, lip_y - 0.022, zz) for zz in (18.0, 26.0)]
        lab.tube(b, f"rail_miniramp_{'e' if x > 26 else 'w'}", pts, 0.025, "metal")
        rails.append(lab.add_rail_guide(f"rail_miniramp_{'e' if x > 26 else 'w'}", "rail", pts, 0.025, "metal"))

    # ---- south street plaza
    frustum(b, "funbox", -3.0, 3.0, -22.0, -18.0, 0.6, 20.0, "concrete")
    b.box("funbox_ledge", (-1.5, 0.6, -20.0), (2.8, 0.9, -19.6), "stone")  # raised ledge on the top deck
    rails.append(lab.add_rail_guide("funbox_ledge", "ledge", [(-1.5, 0.9, -19.6), (2.8, 0.9, -19.6)], 0.0, "stone"))
    flat = [(8.0, 0.35 - 0.025, z) for z in (-18.0, -10.0)]
    lab.tube(b, "rail_flatbar", flat, 0.025, "metal")
    rails.append(lab.add_rail_guide("rail_flatbar", "rail", flat, 0.025, "metal"))
    for z in (-18.0, -14.0, -10.0):
        b.box(f"post_flatbar_{z}", (7.98, 0, z - 0.02), (8.02, 0.3, z + 0.02), "metal")
    b.box("manual_pad", (-14.0, 0.0, -16.0), (-8.0, 0.16, -13.0), "concrete")
    b.box("ledge_long", (-14.0, 0.0, -27.0), (-6.0, 0.45, -26.4), "stone")
    rails.append(lab.add_rail_guide("ledge_long", "ledge", [(-14.0, 0.45, -26.4), (-6.0, 0.45, -26.4)], 0.0, "stone"))
    # Upper platform, 4 steps down toward +z, two handrails; access bank on the far side.
    b.box("stair_platform", (8.0, 0.0, -36.0), (16.0, 0.8, -28.0), "deckTile")
    for k in range(4):
        top = 0.8 - 0.2 * (k + 1)
        if top > 0:
            b.box(f"stair{k}", (8.0, 0.0, -28.0 + 0.35 * k), (16.0, top, -28.0 + 0.35 * (k + 1)), "stone")
    for x in (9.0, 15.0):
        # Kinked handrail: 2 m flat over the platform (room to pop on), then down the stairs.
        hr = [(x, 1.22 - 0.025, -30.0), (x, 1.22 - 0.025, -28.0), (x, 0.42 - 0.025, -26.6), (x, 0.42 - 0.025, -25.8)]
        lab.tube(b, f"rail_handrail_{int(x)}", hr, 0.025, "metal")
        rails.append(lab.add_rail_guide(f"rail_handrail_{int(x)}", "rail", hr, 0.025, "metal"))
        for (px, py, pz) in hr:
            b.box(f"post_handrail_{int(x)}_{pz}", (px - 0.02, 0, pz - 0.02), (px + 0.02, py - 0.025, pz + 0.02), "metal")
    b.extrude("stair_bank", lab.frame_facing((12.0, 0.0, -39.6), (0.0, 0.0, 1.0)), [(0.0, 0.0), (0.8 / math.tan(math.radians(12)), 0.8)], -4.0, 4.0, "concrete", caps=False)
    b.extrude("kicker", lab.frame_facing((-4.0, 0.0, -31.5), (0.0, 0.0, -1.0)), [(0.0, 0.0), (1.1, 0.4), (1.1, 0.0)], -1.0, 1.0, "wood")

    # ---- west: terrace, push-up ramp, snake run
    TOP = 4.0
    b.box("terrace", (-58.0, 0.0, -18.0), (-40.0, TOP, 6.0), "deckTile")
    ramp_prof = lab.bank_profile(8.75, TOP, 3.0, 0.02, 10)
    ramp_len = ramp_prof[-2][0]
    b.extrude("terrace_ramp", lab.frame_facing((-40.0 + ramp_len, 0.0, 0.0), (-1.0, 0.0, 0.0)), ramp_prof, -2.5, 2.5, "concrete")
    # Parapets (0.5 m) on the terrace edges except the ramp and snake entries.
    for (x0, x1, z0, z1) in ((-40.6, -40.0, -18.0, -2.6), (-40.6, -40.0, 2.6, 6.0), (-58.0, -40.0, 5.4, 6.0), (-58.0, -57.4, -18.0, 6.0), (-58.0, -48.0, -18.0, -17.4), (-44.0, -40.0, -18.0, -17.4)):
        b.box(f"parapet_{x0}_{z0}", (x0, TOP, z0), (x1, TOP + 0.5, z1), "stone")
    snake_path = [(-46.0, TOP, -16.0), (-46.0, 3.75, -22.0), (-42.0, 3.35, -28.0), (-35.5, 2.85, -29.5), (-31.0, 2.3, -25.0), (-26.0, 1.7, -23.5),
                  (-22.0, 1.1, -28.0), (-22.0, 0.5, -34.0), (-17.0, 0.0, -37.5), (-12.0, 0.0, -38.0)]
    lines["snake"] = snake_run(b, snake_path)
    lines["terrace_ramp"] = [(-10.0, 0.0, 0.0), (-40.0 + ramp_len, 0.0, 0.0), (-40.0, TOP, 0.0), (-46.0, TOP, -6.0), (-46.0, TOP, -14.0)]

    # ---- east: Sky Garden course (optional mode)
    # Straight south-running line at x = 52.5: bank up, gap, rail bridge, kicker gap, drop to finish.
    CX = 52.5
    b.extrude("course_bank", lab.frame_facing((CX, 0.0, 13.0), (0.0, 0.0, -1.0)), lab.bank_profile(15.0, 1.2, 1.0, 0.02, 8), -2.5, 2.5, "courseTop")
    plats = {"P0": (1.4, 8.6, 1.2), "P1": (-7.5, -0.5, 1.2), "P2": (-22.5, -15.5, 1.0), "P3": (-29.8, -24.3, 1.5), "P4": (-40.0, -32.0, 0.6)}
    for k, (z0, z1, top) in plats.items():
        x0, x1 = CX - 2.5, CX + 2.5
        b.box(f"plat_{k}", (x0, top - 0.35, z0), (x1, top, z1), "courseTop")
        # Contrasting trim band just under the top edge (render only) so every drop reads.
        e, t = 0.03, 0.14
        for nm, lo, hi in (("n", (x0 - e, top - t, z1), (x1 + e, top + 0.002, z1 + e)), ("s", (x0 - e, top - t, z0 - e), (x1 + e, top + 0.002, z0)),
                           ("w", (x0 - e, top - t, z0), (x0, top + 0.002, z1)), ("e", (x1, top - t, z0), (x1 + e, top + 0.002, z1))):
            vis_box(b, f"plat_{k}_trim_{nm}", lo, hi, "courseEdge")
        # Floating-island rock underneath (render only), big enough to read from the ground.
        rock(b, f"plat_{k}_rock", (CX, top - 1.1, (z0 + z1) / 2), ((x1 - x0) * 0.62, 1.25, (z1 - z0) * 0.62), flat_top=True)
    bridge = [(CX, 1.5 - 0.03, -7.1), (CX, 1.3 - 0.03, -15.9)]
    lab.tube(b, "rail_course_bridge", bridge, 0.03, "metal")
    rails.append(lab.add_rail_guide("rail_course_bridge", "rail", bridge, 0.03, "metal"))
    for (px, py, pz) in bridge:
        b.box(f"post_bridge_{pz}", (px - 0.03, py - 0.9, pz - 0.03), (px + 0.03, py - 0.03, pz + 0.03), "metal")
    b.extrude("course_kicker", lab.frame_facing((CX, 1.0, -20.1), (0.0, 0.0, -1.0)), [(0.0, 0.0), (2.4, 0.35), (2.4, 0.0)], -1.2, 1.2, "wood")
    cps = [("start", (CX, 1.2, 5.0), (0, 0, -1.0)), ("cp1", (CX, 1.2, -3.0), (0, 0, -1.0)), ("cp2", (CX, 1.0, -18.0), (0, 0, -1.0)),
           ("cp3", (CX, 1.5, -27.0), (0, 0, -1.0)), ("finish", (CX, 0.6, -36.5), (0, 0, -1.0))]
    for i, (cid, pos, fwd) in enumerate(cps):
        e = bpy.data.objects.new("CHECKPOINT_" + cid, None)
        e.location = lab.to_bl(pos)
        bpy.context.scene.collection.objects.link(e)
        checkpoints.append({"id": cid, "order": i, "position": list(pos), "forward": list(fwd), "radius": 2.6})
        # Checkpoint flag on the platform edge (render only): post + pennant.
        fx, fy, fz = CX + 2.3, pos[1], pos[2]
        cyl_y(b, f"flag_{cid}_post", fx, fz, 0.04, fy, fy + 2.2, "metal", sides=6, collide=False)
        quad(b, f"flag_{cid}", [(fx, fy + 1.3, fz), (fx - 0.9, fy + 1.3, fz), (fx - 0.9, fy + 2.1, fz), (fx, fy + 2.1, fz)], "banner")
    lines["course"] = [(CX, 0.0, 18.0), (CX, 1.2, 5.0), (CX, 1.2, -3.0), (CX, 1.0, -18.0), (CX, 1.5, -27.0), (CX, 0.6, -36.5)]
    # Where a rider must pop (tests drive the line with these; also handy for hint decals).
    course_marks = {"ollies": [(CX, 1.5, 2.7), (CX, 1.5, -5.6), (CX, 1.6, -21.3), (CX, 1.8, -28.6)], "grinds": [(CX, 1.6, -10.0)]}
    # Pink paw hints where to pop (render only, on the deck just before each takeoff).
    for k, (hz, hy) in enumerate([(2.7, 1.2), (-5.6, 1.2), (-19.4, 1.0), (-28.6, 1.5)]):
        s_ = 0.45
        quad(b, f"hint_paw{k}", [(CX - s_, hy + 0.006, hz + s_), (CX + s_, hy + 0.006, hz + s_), (CX + s_, hy + 0.006, hz - s_), (CX - s_, hy + 0.006, hz - s_)], "decal")

    # ---- garden: hedges, aqueduct, gate arch, trees, beds, benches, banners, decals, vistas
    for (x0, x1, z0, z1) in ((-60, 60, 58.5, 60), (-60, 60, -60, -58.5), (-60, -58.5, -60, 60), (58.5, 60, -60, 60)):
        b.box(f"hedge_{x0}_{z0}", (x0, 0, z0), (x1, 1.3, z1), "hedge")
    for i in range(11):
        arch(b, f"aqueduct{i}", -50.0 + i * 10.0, 52.0, 7.0, 6.0, 1.5, 2.2)
    b.mesh("aqueduct_top", [(-55.5, 11.5, 50.9), (55.5, 11.5, 50.9), (55.5, 11.5, 53.1), (-55.5, 11.5, 53.1), (-55.5, 13.0, 50.9), (55.5, 13.0, 50.9), (55.5, 13.0, 53.1), (-55.5, 13.0, 53.1)],
           [(4, 7, 6, 5), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], "stone", collide=False)
    arch(b, "gate", 0.0, 8.0, 5.0, 3.2, 0.9, 1.2)
    for k, (x, z) in enumerate([(-44, 40), (-30, 44), (-12, 42), (8, 44), (24, 40), (40, 44), (-52, 24), (-50, 8), (-54, -30),
                                 (-40, -50), (-20, -50), (4, -52), (24, -50), (44, 30), (40, 20)]):
        tree(b, f"tree{k}", x + rng.uniform(-1, 1), z + rng.uniform(-1, 1), h=rng.uniform(4.2, 6.0), r=rng.uniform(1.6, 2.4))
    for k, (x0, x1, z0, z1) in enumerate([(-34, -24, -6, -4), (24, 34, -6, -4), (-34, -24, 4, 6), (24, 34, 4, 6)]):
        b.box(f"bed{k}", (x0, 0, z0), (x1, 0.35, z1), "stone")
        for c in range(5):
            card_cluster(b, f"bed{k}_bloom{c}", (x0 + (x1 - x0) * (c + 0.5) / 5, 0.75, (z0 + z1) / 2), 0.7, 6)
    for k, (x, z, rot) in enumerate([(-6, 4.5, 0), (6, 4.5, 0), (-6, -4.5, 0), (6, -4.5, 0)]):
        b.box(f"bench{k}", (x - 1.0, 0, z - 0.25), (x + 1.0, 0.45, z + 0.25), "wood")
    for k, (x, z) in enumerate([(-13.0, 11.0), (13.0, 11.0), (-13.0, 33.0), (13.0, 33.0)]):
        b.box(f"post_banner{k}", (x - 0.05, 0, z - 0.05), (x + 0.05, 4.4, z + 0.05), "metal")
        sgn = 1 if x < 0 else -1
        quad(b, f"banner{k}", [(x + sgn * 0.08, 1.6, z), (x + sgn * 1.28, 1.6, z), (x + sgn * 1.28, 4.0, z), (x + sgn * 0.08, 4.0, z)], "banner")
    for name, c, s, y in (("decal_pool", POOL_C, 3.2, -2.2 + 0.006), ("decal_plaza", (0.0, 0.0), 2.6, 0.006), ("decal_miniramp", (26.0, 22.0), 1.4, 0.006)):
        cx, cz = c
        quad(b, name, [(cx - s, y, cz + s), (cx + s, y, cz + s), (cx + s, y, cz - s), (cx - s, y, cz - s)], "decal")
    # Vistas beyond the hedges: cliffs with waterfalls, floating islands (render only).
    for k, (x, z, sx, sy, sz) in enumerate([(85, 90, 26, 28, 16), (40, 110, 30, 34, 18), (-10, 120, 34, 40, 18), (-70, 100, 28, 30, 16), (110, 40, 18, 24, 26)]):
        rock(b, f"cliff{k}", (x, sy * 0.4, z), (sx, sy, sz))
    for k, (x, y, z, w) in enumerate([(70, 6, 82, 5), (32, 10, 97, 6), (-8, 12, 104, 7)]):
        quad(b, f"waterfall{k}", [(x - w / 2, 0, z), (x + w / 2, 0, z), (x + w / 2, y + 18, z), (x - w / 2, y + 18, z)], "water")
    for k, (x, y, z, s) in enumerate([(-80, 34, 40, 9), (70, 40, -30, 11), (20, 46, 90, 8)]):
        rock(b, f"island{k}", (x, y, z), (s, s * 1.2, s * 0.9))
        card_cluster(b, f"island{k}_trees", (x, y + s * 0.7, z), s * 0.7, 16)

    # ---- spawns
    spawns = [
        lab.add_spawn("plaza", (0.0, 0.0, -2.0), (0.0, 0.0, 1.0)),
        lab.add_spawn("pool_deck", (0.0, 0.0, 30.0), (0.0, 0.0, -1.0)),
        lab.add_spawn("mini_bowl", (-26.0, 0.0, 15.0), (0.0, 0.0, 1.0)),
        lab.add_spawn("mini_ramp", (26.0, 0.0, 22.0), (1.0, 0.0, 0.0)),
        lab.add_spawn("street", (0.0, 0.0, -12.0), (0.0, 0.0, -1.0)),
        lab.add_spawn("terrace", (-48.0, TOP, -10.0), (0.0, 0.0, -1.0)),
        lab.add_spawn("course_start", (52.5, 0.0, 18.0), (0.0, 0.0, -1.0)),
    ]

    # ---- export: collision sidecar from COL_, render GLB with VIS_ joined per surface
    data = lab.collision_json(spawns)
    data["rails"] = rails
    data["courses"] = [{"id": "sky_garden", "name": "Sky Garden", "checkpoints": checkpoints, "fallY": 0.3,
                        "parTimes": {"gold": 16.0, "silver": 21.0, "bronze": 30.0}, "marks": course_marks}]
    data["lines"] = {k: [[round(c, 3) for c in p] for p in v] for k, v in lines.items()}
    data["resetBelowY"] = -8.0
    os.makedirs(os.path.dirname(OUT_COL), exist_ok=True)
    with open(OUT_COL, "w") as fh:
        json.dump(data, fh, separators=(",", ":"))
    join_visuals_by_surface()
    for o in bpy.context.view_layer.objects:
        o.select_set(not o.name.startswith(("COL_", "RAIL_")))
    bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format="GLB", use_selection=True, export_extras=True, export_yup=True,
                              export_apply=True, export_materials="NONE", export_normals=True, export_texcoords=True)
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    vis = [o for o in bpy.context.scene.objects if o.name.startswith("VIS_")]
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in vis)
    ctris = sum(len(m["indices"]) // 3 for m in data["meshes"])
    print(f"[build_park] {len(vis)} render meshes ({tris} tris), {len(data['meshes'])} colliders ({ctris} tris), "
          f"{len(rails)} rails, {len(spawns)} spawns, {len(checkpoints)} checkpoints -> {OUT_GLB}")


def join_visuals_by_surface():
    """One render mesh per surface (draw-call budget, spec §12)."""
    groups = {}
    for o in list(bpy.context.scene.objects):
        if o.type == "MESH" and o.name.startswith("VIS_"):
            groups.setdefault(o.get("surface", "concrete"), []).append(o)
    for surface, obs in groups.items():
        for o in bpy.context.view_layer.objects:
            o.select_set(False)
        for o in obs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = obs[0]
        if len(obs) > 1:
            bpy.ops.object.join()
        ob = bpy.context.view_layer.objects.active
        ob.name = "VIS_" + surface
        ob["surface"] = surface


if __name__ == "__main__":
    main()
    sys.exit(0)
