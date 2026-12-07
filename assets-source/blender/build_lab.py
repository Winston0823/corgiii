"""
Corgi Skate — physics laboratory builder (spec §8 "physics laboratory first").

Builds the graybox lab in Blender with the scene conventions from the spec:
  VIS_*  render meshes (exported to GLB)
  COL_*  static collision proxies (exported to a sidecar JSON with smooth corner normals)
  SPAWN_* marker empties (exported in both)

Run (headless, Blender-as-a-module):
  .venv-blender/bin/python assets-source/blender/build_lab.py
or with a Blender binary:
  blender --background --python assets-source/blender/build_lab.py

Outputs:
  assets-source/blender/lab.blend
  public/assets/levels/lab.glb
  public/assets/levels/lab.collision.json

Geometry is authored in *runtime* coordinates (meters, Y-up, +Z forward, +X lateral)
and converted to Blender coordinates (Z-up) with to_bl(). The glTF exporter converts
back to Y-up. tests/unit/labAsset.test.ts checks GLB bounds against the collision JSON.
"""
import json
import math
import os
import sys

import bpy  # must be imported before bmesh when running as a module
import bmesh

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_GLB = os.path.join(ROOT, "public", "assets", "levels", "lab.glb")
OUT_COL = os.path.join(ROOT, "public", "assets", "levels", "lab.collision.json")
OUT_BLEND = os.path.join(ROOT, "assets-source", "blender", "lab.blend")
SMOOTH_ANGLE_DEG = 30.0  # edges sharper than this keep hard normals (lips, wall joints)


def to_bl(p):
    """runtime (x, y_up, z_fwd) -> Blender (x, y, z_up). glTF export maps back."""
    x, y, z = p
    return (x, -z, y)


def from_bl(v):
    return (v[0], v[2], -v[1])


# --------------------------------------------------------------------------- frames
class Frame:
    """Local authoring frame: origin, 'fwd' = direction the rider approaches/climbs,
    'lat' = sideways extrusion axis. Both horizontal unit vectors in runtime coords."""

    def __init__(self, origin, fwd, lat):
        self.o, self.f, self.l = origin, fwd, lat

    def pt(self, a, b, y):  # a: lateral, b: forward, y: up
        o, f, l = self.o, self.f, self.l
        return (o[0] + l[0] * a + f[0] * b, o[1] + y, o[2] + l[2] * a + f[2] * b)


def frame_facing(origin, fwd):
    f = fwd
    lat = (f[2], 0.0, -f[0])  # perpendicular, horizontal
    return Frame(origin, (f[0], 0.0, f[2]), lat)


# --------------------------------------------------------------------------- profiles
def arc(R, a0, a1, segs, b0=0.0, y0=0.0, concave=True):
    """Concave transition arc starting tangent to flat. Returns (b, y) points."""
    pts = []
    for i in range(segs + 1):
        t = math.radians(a0 + (a1 - a0) * i / segs)
        pts.append((b0 + R * math.sin(t), y0 + R * (1 - math.cos(t))))
    return pts


def quarter_profile(R, angle, deck, segs, ext=0.0):
    """Quarter pipe: arc from flat up to `angle` deg, optional vertical extension,
    flat deck, back wall. Open bottom (no face on the ground plane)."""
    pts = arc(R, 0, angle, segs)
    b, y = pts[-1]
    if ext > 0:
        pts.append((b, y + ext))
        y += ext
    pts.append((b + deck, y))
    pts.append((b + deck, 0.0))
    return pts


def bank_profile(theta, H, fillet, deck, segs):
    """Straight bank of slope theta (deg) to height H, with concave fillet at the
    bottom and convex fillet at the top so the seam has continuous normals."""
    th = math.radians(theta)
    pts = arc(fillet, 0, theta, segs)
    b1, y1 = pts[-1]
    # convex top fillet: rises fillet*(1-cos) as well; straight part fills the rest
    top_rise = fillet * (1 - math.cos(th))
    straight = (H - y1 - top_rise) / math.sin(th)
    b2, y2 = b1 + straight * math.cos(th), y1 + straight * math.sin(th)
    pts.append((b2, y2))
    # convex fillet: centre lies below the surface at (b2 + R sin th, y2 - R cos th);
    # surface point at slope angle t is centre + R(-sin t, cos t), t: th -> 0.
    cb, cy = b2 + fillet * math.sin(th), y2 - fillet * math.cos(th)
    for i in range(1, segs + 1):
        t = th * (1 - i / segs)
        pts.append((cb - fillet * math.sin(t), cy + fillet * math.cos(t)))
    b3, y3 = pts[-1]
    pts.append((b3 + deck, y3))
    pts.append((b3 + deck, 0.0))
    return pts


def spine_profile(R, angle, segs):
    left = arc(R, 0, angle, segs)
    bA, yA = left[-1]
    right = [(2 * bA - b, y) for (b, y) in reversed(left[:-1])]
    return left + right


# --------------------------------------------------------------------------- builders
class Builder:
    def __init__(self):
        self.objects = []  # (name, kind, surface)

    def mesh(self, name, verts, faces, surface, collide=True, visual=True):
        made = []
        for prefix, want in (("VIS_", visual), ("COL_", collide)):
            if not want:
                continue
            me = bpy.data.meshes.new(prefix + name)
            bm = bmesh.new()
            bv = [bm.verts.new(to_bl(v)) for v in verts]
            for f in faces:
                try:
                    bm.faces.new([bv[i] for i in f])
                except ValueError:
                    pass  # duplicate face
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            # recalc only guarantees consistency; on an open surface (pool, ground, ramp) it can
            # pick the wrong side. Open surfaces are ridden from above: net normal must point up.
            if any(e.is_boundary for e in bm.edges) and sum(f.normal.z * f.calc_area() for f in bm.faces) < 0:
                bmesh.ops.reverse_faces(bm, faces=bm.faces)
            bm.to_mesh(me)
            bm.free()
            ob = bpy.data.objects.new(prefix + name, me)
            ob["surface"] = surface
            ob["obstacle"] = name
            bpy.context.scene.collection.objects.link(ob)
            bpy.context.view_layer.objects.active = ob
            for o in bpy.context.view_layer.objects:
                o.select_set(False)
            ob.select_set(True)
            bpy.ops.object.shade_smooth_by_angle(angle=math.radians(SMOOTH_ANGLE_DEG))
            if prefix == "COL_":
                ob.hide_render = True
            made.append(ob)
        return made

    def extrude(self, name, frame, profile, a0, a1, surface, caps=True):
        """Extrude a (b, y) polyline along the frame's lateral axis from a0 to a1."""
        n = len(profile)
        verts = [frame.pt(a0, b, y) for b, y in profile] + [frame.pt(a1, b, y) for b, y in profile]
        faces = [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)]
        if caps:
            faces.append(tuple(range(n)))
            faces.append(tuple(n + i for i in reversed(range(n))))
        return self.mesh(name, verts, faces, surface)

    def box(self, name, mn, mx, surface, bottom=False):
        x0, y0, z0 = mn
        x1, y1, z1 = mx
        v = [(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1),
             (x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)]
        f = [(4, 7, 6, 5), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        if bottom:
            f.append((0, 3, 2, 1))
        return self.mesh(name, v, f, surface)


def build_ground_with_hole(b, half, hole_c, hole_half):
    """Ground plane x∈[-half_x, half_x], z∈[zmin,zmax] with a square hole for the bowl."""
    (xmin, xmax, zmin, zmax) = half
    hx0, hx1 = hole_c[0] - hole_half, hole_c[0] + hole_half
    hz0, hz1 = hole_c[1] - hole_half, hole_c[1] + hole_half
    xs = [xmin, hx0, hx1, xmax]
    zs = [zmin, hz0, hz1, zmax]
    verts, faces = [], []
    idx = {}
    for i, x in enumerate(xs):
        for j, z in enumerate(zs):
            idx[(i, j)] = len(verts)
            verts.append((x, 0.0, z))
    for i in range(3):
        for j in range(3):
            if i == 1 and j == 1:
                continue  # hole
            faces.append((idx[(i, j)], idx[(i, j + 1)], idx[(i + 1, j + 1)], idx[(i + 1, j)]))
    b.mesh("ground", verts, faces, "concrete")


def build_bowl(b, c, half, r_bottom, R, angle, segs_profile, segs_round):
    """Sunken round bowl (surface of revolution) whose deck fills a square hole."""
    cx, cz = c
    prof = [(r_bottom + bb, yy) for bb, yy in arc(R, 0, angle, segs_profile)]
    depth = prof[-1][1]
    prof = [(0.0, 0.0)] + [(r, y) for r, y in prof]  # centre + flat bottom start
    prof = [(r, y - depth) for r, y in prof]          # lip at y = 0
    verts, faces = [], []
    ring = []
    for k in range(segs_round):
        th = 2 * math.pi * k / segs_round
        c_, s_ = math.cos(th), math.sin(th)
        col = []
        for i, (r, y) in enumerate(prof):
            if i == 0:
                continue
            col.append(len(verts))
            verts.append((cx + r * c_, y, cz + r * s_))
        d = half / max(abs(c_), abs(s_))
        col.append(len(verts))
        verts.append((cx + d * c_, 0.0, cz + d * s_))
        ring.append(col)
    centre = len(verts)
    verts.append((cx, prof[0][1], cz))
    for k in range(segs_round):
        a, n = ring[k], ring[(k + 1) % segs_round]
        faces.append((centre, n[0], a[0]))
        for i in range(len(a) - 1):
            faces.append((a[i], n[i], n[i + 1], a[i + 1]))
    b.mesh("bowl", verts, faces, "painted")
    return depth


def tube(b, name, centre_pts, radius, surface, sides=10):
    """Round rail mesh along a polyline (runtime coords), closed end caps."""
    verts, faces = [], []
    n = len(centre_pts)
    for i, c in enumerate(centre_pts):
        a = centre_pts[max(i - 1, 0)]
        z = centre_pts[min(i + 1, n - 1)]
        t = [z[k] - a[k] for k in range(3)]
        tl = math.sqrt(sum(x * x for x in t)) or 1.0
        t = [x / tl for x in t]
        # frame: up projected perpendicular to tangent, side = t x up
        up = [0.0, 1.0, 0.0]
        d = sum(up[k] * t[k] for k in range(3))
        u = [up[k] - d * t[k] for k in range(3)]
        ul = math.sqrt(sum(x * x for x in u))
        u = [x / ul for x in u]
        sd = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]]
        for j in range(sides):
            ang = 2 * math.pi * j / sides
            verts.append(tuple(c[k] + radius * (math.cos(ang) * u[k] + math.sin(ang) * sd[k]) for k in range(3)))
    for i in range(n - 1):
        for j in range(sides):
            a0, a1 = i * sides + j, i * sides + (j + 1) % sides
            faces.append((a0, a1, a1 + sides, a0 + sides))
    faces.append(tuple(range(sides)))
    faces.append(tuple((n - 1) * sides + j for j in reversed(range(sides))))
    b.mesh(name, verts, faces, surface)


def add_rail_guide(rid, kind, pts, radius, surface):
    """RAIL_ guide: an edge-only mesh in the .blend (not exported to GLB); the
    runtime gets sampled points from the sidecar JSON."""
    me = bpy.data.meshes.new("RAIL_" + rid)
    me.from_pydata([to_bl(p) for p in pts], [(i, i + 1) for i in range(len(pts) - 1)], [])
    ob = bpy.data.objects.new("RAIL_" + rid, me)
    ob["kind"], ob["radius"], ob["surface"] = kind, radius, surface
    bpy.context.scene.collection.objects.link(ob)
    return {"id": rid, "kind": kind, "radius": radius, "surface": surface,
            "points": [[round(c, 5) for c in p] for p in pts]}


def add_spawn(name, pos, fwd):
    ob = bpy.data.objects.new("SPAWN_" + name, None)
    ob.location = to_bl(pos)
    ob["heading"] = list(fwd)
    bpy.context.scene.collection.objects.link(ob)
    return {"id": name, "position": list(pos), "forward": list(fwd)}


# --------------------------------------------------------------------------- export
def collision_json(spawns):
    deps = bpy.context.evaluated_depsgraph_get()
    meshes = []
    for ob in bpy.context.scene.objects:
        if not ob.name.startswith("COL_"):
            continue
        ev = ob.evaluated_get(deps)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        mw = ob.matrix_world
        positions = []
        for v in me.vertices:
            w = mw @ v.co
            positions.extend(round(c, 6) for c in from_bl(w))
        indices, normals = [], []
        cn = me.corner_normals
        nm = mw.to_3x3().inverted().transposed()
        for tri in me.loop_triangles:
            indices.extend(tri.vertices)
            for li in tri.loops:
                n = (nm @ cn[li].vector).normalized()
                normals.extend(round(c, 5) for c in from_bl(n))
        meshes.append({
            "id": ob.name[4:],
            "surface": ob.get("surface", "concrete"),
            "positions": positions,
            "indices": indices,
            "cornerNormals": normals,
        })
        ev.to_mesh_clear()
    return {
        "version": 1,
        "units": "meters, Y-up, +Z forward",
        "source": "assets-source/blender/build_lab.py",
        "meshes": meshes,
        "spawns": spawns,
        "resetBelowY": -8.0,
    }


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    b = Builder()

    # Ground: x∈[-40,40], z∈[-20,60]; bowl hole centred (-26, 42), half-size 8.
    bowl_c, bowl_half = (-26.0, 42.0), 8.0
    build_ground_with_hole(b, (-40.0, 40.0, -20.0, 60.0), bowl_c, bowl_half)

    # Lane A: 25 m flat run then a continuous 2 m radius quarter pipe (90°) at z=30.
    qp = frame_facing((0.0, 0.0, 30.0), (0.0, 0.0, 1.0))
    b.extrude("quarter_r2", qp, quarter_profile(2.0, 90.0, 2.0, 36), -4.0, 4.0, "painted")

    # Banks 10° and 20° (height 1.5 m) with 1 m fillets at both seams.
    b.extrude("bank10", frame_facing((-10.0, 0.0, 8.0), (0.0, 0.0, 1.0)),
              bank_profile(10.0, 1.5, 1.0, 3.0, 8), -2.0, 2.0, "concrete")
    b.extrude("bank20", frame_facing((-16.0, 0.0, 8.0), (0.0, 0.0, 1.0)),
              bank_profile(20.0, 1.5, 1.0, 3.0, 10), -2.0, 2.0, "concrete")

    # Half pipe along z (rider rolls in ±x): two 2 m radius quarters, 4 m flat bottom.
    hp_l = frame_facing((10.0, 0.0, 12.0), (-1.0, 0.0, 0.0))
    hp_r = frame_facing((14.0, 0.0, 12.0), (1.0, 0.0, 0.0))
    b.extrude("halfpipe_l", hp_l, quarter_profile(2.0, 90.0, 1.0, 36), -6.0, 6.0, "wood")
    b.extrude("halfpipe_r", hp_r, quarter_profile(2.0, 90.0, 1.0, 36), -6.0, 6.0, "wood")

    # Spine/transfer: two 70° transitions back to back (apex x=24 + R sin70).
    sp = frame_facing((22.0, 0.0, 10.0), (1.0, 0.0, 0.0))
    b.extrude("spine", sp, spine_profile(2.0, 70.0, 28), -4.0, 4.0, "wood")

    # Curb (0.15 m) in the left half of the flat lane, and a stair platform with access bank.
    b.box("curb", (-5.0, 0.0, 15.0), (-1.5, 0.15, 15.4), "concrete")
    b.box("platform", (30.0, 0.0, 14.0), (36.0, 0.6, 24.0), "concrete")
    for i in range(3):  # 3 steps down toward -z, 0.2 m tall, 0.3 m deep
        top = 0.6 - 0.2 * (i + 1)
        if top <= 0:
            break
        b.box(f"stair{i}", (30.0, 0.0, 14.0 - 0.3 * (i + 1)), (36.0, top, 14.0 - 0.3 * i), "concrete")
    b.extrude("platform_bank", frame_facing((33.0, 0.0, 27.4), (0.0, 0.0, -1.0)),
              [(0.0, 0.0), (0.6 / math.tan(math.radians(10)), 0.6)], -3.0, 3.0, "concrete", caps=False)

    # Sunken bowl: flat bottom r=2, 2.4 m radius transition to 75°, lip at ground level.
    depth = build_bowl(b, bowl_c, bowl_half, 2.0, 2.4, 75.0, 24, 64)

    # Rails & ledge (spec §8 lab: straight and curved rails, ledge). One line along z=-10:
    # straight round rail then a 5 m radius quarter-circle rail; a ledge alongside.
    rails = []
    r_rad, r_top = 0.025, 0.40
    straight = [(x, r_top - r_rad, -10.0) for x in [-8.0 + 0.25 * i for i in range(25)]]
    tube(b, "rail_straight", straight, r_rad, "metal")
    rails.append(add_rail_guide("rail_straight", "rail", straight, r_rad, "metal"))
    cx, cz, R = 4.0, -15.0, 5.0
    curved = [(cx + R * math.sin(math.radians(a)), 0.35 - r_rad, cz + R * math.cos(math.radians(a)))
              for a in [i * 90.0 / 40 for i in range(41)]]
    tube(b, "rail_curved", curved, r_rad, "metal")
    rails.append(add_rail_guide("rail_curved", "rail", curved, r_rad, "metal"))
    for (px, py, pz) in [straight[0], straight[12], straight[-1], curved[0], curved[20], curved[-1]]:
        b.box(f"post_{px:.1f}_{pz:.1f}", (px - 0.02, 0.0, pz - 0.02), (px + 0.02, py - r_rad, pz + 0.02), "metal")
    b.box("ledge", (-8.0, 0.0, -14.3), (-2.0, 0.4, -13.8), "concrete")
    rails.append(add_rail_guide("ledge", "ledge", [(-8.0, 0.4, -13.8), (-2.0, 0.4, -13.8)], 0.0, "concrete"))

    spawns = [
        add_spawn("start", (0.0, 0.0, 0.0), (0.0, 0.0, 1.0)),
        add_spawn("flat", (0.0, 0.0, -15.0), (0.0, 0.0, 1.0)),
        add_spawn("bank10", (-10.0, 0.0, 0.0), (0.0, 0.0, 1.0)),
        add_spawn("bank20", (-16.0, 0.0, 0.0), (0.0, 0.0, 1.0)),
        add_spawn("halfpipe", (12.0, 0.0, 12.0), (1.0, 0.0, 0.0)),
        add_spawn("spine", (16.0, 0.0, 10.0), (1.0, 0.0, 0.0)),
        add_spawn("bowl", (bowl_c[0], -depth, bowl_c[1]), (1.0, 0.0, 0.0)),
        add_spawn("platform", (33.0, 0.0, 34.0), (0.0, 0.0, -1.0)),
        add_spawn("rails", (-22.0, 0.0, -10.0), (1.0, 0.0, 0.0)),
        add_spawn("ledge", (-22.0, 0.0, -13.3), (1.0, 0.0, 0.0)),
    ]

    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    data = collision_json(spawns)
    data["rails"] = rails
    with open(OUT_COL, "w") as fh:
        json.dump(data, fh, separators=(",", ":"))

    # GLB: visual meshes + spawn markers only (collision lives in the sidecar JSON).
    for o in bpy.context.view_layer.objects:
        o.select_set(not o.name.startswith(("COL_", "RAIL_")))
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB, export_format="GLB", use_selection=True,
        export_extras=True, export_yup=True, export_apply=True,
        export_materials="NONE", export_normals=True,
    )
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    tris = sum(len(m["indices"]) // 3 for m in data["meshes"])
    print(f"[build_lab] wrote {OUT_GLB}, {OUT_COL} ({len(data['meshes'])} colliders, {tris} tris), {OUT_BLEND}")


if __name__ == "__main__":
    main()
    sys.exit(0)
