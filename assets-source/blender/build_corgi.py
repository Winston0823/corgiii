"""
Corgi Skate — hero corgi build (spec §7, P5).

Source mesh: Tripo text-to-3D variant "a" (assets-source/tripo/a.glb, task in a.task.json),
chosen for a true quadruped stance, big ears, white blaze, chest ruff and fluffy tail, after
the approved hero concept and the corgi reference photos.

This script (headless Blender 5.3 via bpy):
  1. imports and normalises the mesh (head -> runtime +Z, paw spacing 0.36 m, paws at y=0),
  2. finds landmarks (corgi_landmarks.py),
  3. builds a quadruped armature (spine, neck, head, jaw, ears, 4 legs, tail, scarf, eyelids,
     tongue) with leg IK used only while authoring,
  4. skins the mesh by weighting a watertight voxel proxy and transferring the weights,
  5. builds accessories after the hero art: goggles on the forehead, lavender scarf with
     trailing tails, small satchel, tongue (blep), eyelids (blink/wink),
  6. authors the in-place clips from spec §7 with IK-planted paws, bakes them to FK keys,
  7. exports public/assets/characters/corgi.glb + corgi.manifest.json and saves corgi.blend.

Run:  .venv-blender/bin/python assets-source/blender/build_corgi.py
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402  (bpy before bmesh when running as a module)
import bmesh  # noqa: E402
from mathutils import Vector  # noqa: E402

from corgi_landmarks import import_and_normalise, landmarks  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = os.path.join(ROOT, "assets-source", "tripo", "a.glb")
OUT_DIR = os.path.join(ROOT, "public", "assets", "characters")
OUT_GLB = os.path.join(OUT_DIR, "corgi.glb")
OUT_MANIFEST = os.path.join(OUT_DIR, "corgi.manifest.json")
OUT_BLEND = os.path.join(ROOT, "assets-source", "blender", "corgi.blend")
FPS = 30
X = Vector((1, 0, 0))
D = math.radians


# --------------------------------------------------------------------------- helpers
def mode(m):
    if bpy.context.object and bpy.context.object.mode != m:
        bpy.ops.object.mode_set(mode=m)


def select_only(*obs):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]


def material(name, rgba, rough=0.8, metal=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if alpha < 1:
        bsdf.inputs["Alpha"].default_value = alpha
    return m


def strip(ob):
    """Body percentiles along the spine: (belly z, back z) of the central strip at y."""
    V = [v.co for v in ob.data.vertices]

    def at(y, half=0.03):
        zz = sorted(v.z for v in V if abs(v.y - y) < half and abs(v.x) < 0.05)
        if not zz:
            return 0.1, 0.3
        return zz[int(len(zz) * 0.08)], zz[int(len(zz) * 0.9)]
    return at


# --------------------------------------------------------------------------- open mouth
MOUTH = {"drop": 0.036, "half_width": 0.05, "angle": 40.0, "hinge_back": 0.085}


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def open_mouth(ob, L):
    """Open the corgi's mouth into a happy 'D' grin like the hero art: bisect the muzzle along
    the mouth line, split the cut inside the mouth width, and rotate the lower jaw down about
    a hinge behind the muzzle with a falloff that keeps the mouth corners closed. Returns the
    mouth geometry used to place the cavity and the tongue."""
    nose = L["nose"]
    x0 = nose.x
    zc = nose.z - MOUTH["drop"]
    W = MOUTH["half_width"]
    hinge_y = nose.y + MOUTH["hinge_back"]
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    region = [f for f in bm.faces if abs(f.calc_center_median().x - x0) < W + 0.025
              and f.calc_center_median().y < nose.y + 0.07 and zc - 0.035 < f.calc_center_median().z < zc + 0.03]
    geom = list({e for f in region for e in f.edges}) + region + list({v for f in region for v in f.verts})
    res = bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=(0, 0, zc), plane_no=(0, 0, 1))
    cut = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)
           and all(abs(v.co.x - x0) < W and v.co.y < nose.y + 0.05 for v in e.verts)]
    bmesh.ops.split_edges(bm, edges=cut)
    # Lower jaw: vertices of front faces below the cut; rotate about X through the hinge.
    lower = set()
    for f in bm.faces:
        c = f.calc_center_median()
        if c.z < zc and c.z > zc - 0.12 and abs(c.x - x0) < W + 0.01 and c.y < hinge_y:
            lower.update(f.verts)
    ang = math.radians(MOUTH["angle"])
    moved = 0
    for v in lower:
        if v.co.z > zc + 1e-4:
            continue
        w = smoothstep(W, W * 0.3, abs(v.co.x - x0))  # corners stay closed -> 'D' smile
        w *= smoothstep(zc - 0.12, zc - 0.06, v.co.z)  # blend into the chin below
        w *= smoothstep(hinge_y, hinge_y - 0.03, v.co.y)  # nothing behind the hinge moves
        if w <= 0:
            continue
        a = ang * w
        dy, dz = v.co.y - hinge_y, v.co.z - zc
        # rotate so the front of the jaw swings DOWN (front dy < 0 -> z decreases)
        v.co.y = hinge_y + dy * math.cos(a) - dz * math.sin(a)
        v.co.z = zc + dy * math.sin(a) + dz * math.cos(a)
        moved += 1
    # Lift the upper lip corners a touch (smile).
    for f in region:
        for v in f.verts:
            if v.co.z > zc and abs(v.co.x - x0) < W:
                v.co.z += 0.003 * smoothstep(W * 0.2, W, abs(v.co.x - x0))
    bm.to_mesh(me)
    bm.free()
    me.update()
    # Lower lip front-centre after opening (for the tongue path).
    dy = (nose.y + 0.006) - hinge_y
    lip = Vector((x0, hinge_y + dy * math.cos(ang), zc + dy * math.sin(ang)))
    print(f"[mouth] cut edges {len(cut)}, jaw verts moved {moved}, lower lip at {tuple(round(c, 3) for c in lip)}")
    return {"x0": x0, "zc": zc, "W": W, "hinge_y": hinge_y, "lip": lip, "nose": nose}


def tube_along(name, pts, widths, thick, mat, groove=0.0):
    """Flattened tube (elliptical cross-section) along points; rounded tip; optional centre groove."""
    bm = bmesh.new()
    rings = []
    seg = 14
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        side = Vector((1, 0, 0))
        up = t.cross(side).normalized()
        side = up.cross(t).normalized()
        w = widths[i]
        th = thick * (0.35 if i == len(pts) - 1 else 1.0)
        ring = []
        for k in range(seg):
            a = 2 * math.pi * k / seg
            sx, sy = math.cos(a) * w / 2, math.sin(a) * th / 2
            if sy > 0 and groove:
                sy -= groove * math.exp(-(sx / (w * 0.18)) ** 2)
            ring.append(bm.verts.new(p + side * sx + up * sy))
        rings.append(ring)
    for r0, r1 in zip(rings, rings[1:]):
        for k in range(seg):
            bm.faces.new((r0[k], r0[(k + 1) % seg], r1[(k + 1) % seg], r1[k]))
    bm.faces.new(list(reversed(rings[0])))
    tip = bm.verts.new(pts[-1] + (pts[-1] - pts[-2]).normalized() * widths[-1] * 0.35)
    for k in range(seg):
        bm.faces.new((rings[-1][k], rings[-1][(k + 1) % seg], tip))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    sub = ob.modifiers.new("sub", "SUBSURF")
    sub.levels = 2
    select_only(ob)
    bpy.ops.object.modifier_apply(modifier="sub")
    for p in ob.data.polygons:
        p.use_smooth = True
    ob.data.materials.append(mat)
    return ob


# --------------------------------------------------------------------------- armature
def build_armature(ob, L):
    at = strip(ob)
    fy, ry = L["front_y"], L["rear_y"]
    belly_r, back_r = at(ry)
    belly_m, back_m = at(0.0)
    belly_f, back_f = at(fy + 0.02)
    zr = (belly_r + back_r) / 2
    zm = (belly_m + back_m) / 2
    zf = min((belly_f + back_f) / 2, zm + 0.06)
    head = L["head"]
    nose = L.get("nose", head + Vector((0, -0.09, 0.04)))
    eyes = L.get("eyes", {})

    arm_data = bpy.data.armatures.new("corgi_rig")
    arm = bpy.data.objects.new("corgi_rig", arm_data)
    bpy.context.scene.collection.objects.link(arm)
    select_only(arm)
    mode("EDIT")
    eb = arm_data.edit_bones

    def bone(name, h, t, parent=None, deform=True, roll_up=None, connect=False):
        b = eb.new(name)
        b.head, b.tail = Vector(h), Vector(t)
        if parent:
            b.parent = eb[parent]
            b.use_connect = connect
        b.use_deform = deform
        # Consistent rolls: local X = world -X for spine/leg bones, so +X rotation = pitch.
        b.align_roll(Vector(roll_up) if roll_up else (Vector((0, 0, 1)) if abs((b.tail - b.head).normalized().z) < 0.7 else Vector((0, -1, 0))))
        return b

    bone("root", (0, 0, 0), (0, -0.12, 0), deform=False)
    bone("pelvis", (0, ry + 0.03, zr), (0, ry - 0.06, zr + 0.005), "root")
    bone("spine", (0, ry - 0.06, zr + 0.005), (0, 0.0, zm), "pelvis", connect=True)
    bone("chest", (0, 0.0, zm), (0, fy + 0.01, zf), "spine", connect=True)
    neck_t = Vector((0, (fy + head.y) / 2, (zf + head.z) / 2 + 0.02))
    bone("neck", (0, fy + 0.01, zf), neck_t, "chest", connect=True)
    bone("head", neck_t, (0, head.y - 0.06, head.z + 0.06), "neck", connect=True)
    zc = nose.z - MOUTH["drop"]
    bone("jaw", (nose.x, nose.y + MOUTH["hinge_back"], zc), (nose.x, nose.y + 0.005, zc - 0.03), "head")
    bone("tongue", (nose.x, nose.y + 0.03, zc - 0.015), (nose.x, nose.y - 0.008, zc - 0.05), "jaw")
    for side, sx in (("L", 1), ("R", -1)):
        tip = L["ears"][side]
        base = tip + (head - tip) * 0.55
        base.z = max(base.z, head.z + 0.08)
        bone(f"ear_{side}", base, tip, "head", roll_up=(0, -1, 0))
        if side in eyes:
            e = eyes[side]
            bone(f"eyelid_{side}", e + Vector((0, 0.01, 0)), e + Vector((0, -0.02, 0)), "head")
        else:
            e = head + Vector((sx * 0.065, -0.005, 0.07))
            bone(f"eyelid_{side}", e + Vector((0, 0.01, 0)), e + Vector((0, -0.02, 0)), "head")
    # Legs. Front: shoulder -> elbow -> paw; rear: hip -> knee/hock -> hind paw.
    for side in ("L", "R"):
        for end, parent in (("F", "chest"), ("R", "pelvis")):
            p = L["paws"][end + side]
            top_z = (zf if end == "F" else zr) - 0.01
            pre = "front" if end == "F" else "rear"
            top = Vector((p.x * 0.8, p.y, top_z))
            # Natural bend (front elbows back, hind knees forward): IK gets a stable bend plane
            # and slack instead of a fully straight, singular chain.
            mid = Vector((p.x * 0.95, p.y + (0.04 if end == "F" else -0.045), max(0.08, top_z * 0.5)))
            low = Vector((p.x, p.y, 0.035))
            toe = Vector((p.x, p.y - 0.045, 0.012))
            bone(f"{pre}_upper_{side}", top, mid, parent)
            bone(f"{pre}_lower_{side}", mid, low, f"{pre}_upper_{side}", connect=True)
            bone(f"{pre}_paw_{side}", low, toe, f"{pre}_lower_{side}", connect=True, roll_up=(0, 0, 1))
            # IK target + pole (authoring only; not exported: non-deform)
            # IK target = exact copy of the paw bone (so copying its rotation is identity at rest)
            bone(f"ik_{pre}_{side}", low, toe, "root", deform=False, roll_up=(0, 0, 1))
            pole_y = p.y + (0.25 if end == "F" else -0.25)  # front elbows point back, hind knees forward
            bone(f"pole_{pre}_{side}", (p.x * 1.2, pole_y, top_z * 0.5), (p.x * 1.2, pole_y, top_z * 0.5 + 0.03), "root", deform=False)
    tail_tip = L["tail_tip"]
    tail_base = Vector((0, ry + 0.08, zr + 0.06))
    tmid = (tail_base + tail_tip) / 2 + Vector((0, 0, 0.02))
    bone("tail_1", tail_base, tmid, "pelvis")
    bone("tail_2", tmid, tail_tip, "tail_1", connect=True)
    # Scarf: neck ring follows the neck; two tails trail back over the shoulders.
    s0 = Vector((0, fy + 0.06, zf + 0.09))
    bone("scarf_1", s0, s0 + Vector((0.02, 0.09, 0.0)), "chest")
    bone("scarf_2", s0 + Vector((0.02, 0.09, 0.0)), s0 + Vector((0.035, 0.18, -0.02)), "scarf_1", connect=True)
    bone("scarf_3", s0 + Vector((0.035, 0.18, -0.02)), s0 + Vector((0.05, 0.27, -0.05)), "scarf_2", connect=True)
    mode("POSE")
    for side in ("L", "R"):
        for pre in ("front", "rear"):
            ik = arm.pose.bones[f"{pre}_lower_{side}"].constraints.new("IK")
            ik.target, ik.subtarget = arm, f"ik_{pre}_{side}"
            ik.pole_target, ik.pole_subtarget = arm, f"pole_{pre}_{side}"
            ik.pole_angle = D(-90)
            ik.chain_count = 2
            cr = arm.pose.bones[f"{pre}_paw_{side}"].constraints.new("COPY_ROTATION")
            cr.target, cr.subtarget = arm, f"ik_{pre}_{side}"
    for pb in arm.pose.bones:
        pb.rotation_mode = "XYZ"
    mode("OBJECT")
    tune_pole_angles(arm)
    return arm, {"zr": zr, "zm": zm, "zf": zf, "s0": s0}


def tune_pole_angles(arm):
    """Pick each leg's IK pole angle so the solved chain matches the rest pose (no twist)."""
    def twist(chain):
        bpy.context.view_layer.update()
        err = 0.0
        for name in chain:
            pb = arm.pose.bones[name]
            err += pb.matrix.to_quaternion().rotation_difference(pb.bone.matrix_local.to_quaternion()).angle
        return err

    for side in ("L", "R"):
        for pre in ("front", "rear"):
            con = arm.pose.bones[f"{pre}_lower_{side}"].constraints["IK"]
            chain = (f"{pre}_upper_{side}", f"{pre}_lower_{side}")
            best = min(range(-180, 180, 5), key=lambda a: (setattr(con, "pole_angle", D(a)), twist(chain))[1])
            best = min([best + d for d in range(-5, 6)], key=lambda a: (setattr(con, "pole_angle", D(a)), twist(chain))[1])
            con.pole_angle = D(best)
            print(f"[rig] pole {pre}_{side} = {best} deg, rest twist {math.degrees(twist(chain)):.2f} deg")


# --------------------------------------------------------------------------- skinning
def skin(ob, arm, closed=None):
    """Automatic weights on a watertight voxel proxy, transferred to the Tripo mesh.
    `closed` = copy of the mesh before the mouth was opened (keeps the proxy watertight)."""
    select_only(ob)
    src = closed or ob
    proxy = src.copy()
    proxy.data = src.data.copy()
    proxy.name = "weight_proxy"
    bpy.context.scene.collection.objects.link(proxy)
    rem = proxy.modifiers.new("vox", "REMESH")
    rem.mode, rem.voxel_size = "VOXEL", 0.008
    select_only(proxy)
    bpy.ops.object.modifier_apply(modifier="vox")
    select_only(proxy, arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    groups = [g.name for g in proxy.vertex_groups]
    filled = sum(1 for v in proxy.data.vertices if v.groups)
    print(f"[skin] proxy verts {len(proxy.data.vertices)}, weighted {filled}, groups {len(groups)}")
    for g in groups:
        ob.vertex_groups.new(name=g)
    dt = ob.modifiers.new("dt", "DATA_TRANSFER")
    dt.object = proxy
    dt.use_vert_data = True
    dt.data_types_verts = {"VGROUP_WEIGHTS"}
    dt.vert_mapping = "POLYINTERP_NEAREST"
    dt.layers_vgroup_select_src = "ALL"
    dt.layers_vgroup_select_dst = "NAME"
    select_only(ob)
    bpy.ops.object.modifier_apply(modifier="dt")
    bpy.ops.object.vertex_group_limit_total(limit=4)
    bpy.ops.object.vertex_group_normalize_all(lock_active=False)
    bpy.data.objects.remove(proxy)
    am = ob.modifiers.new("armature", "ARMATURE")
    am.object = arm
    ob.parent = arm
    unweighted = sum(1 for v in ob.data.vertices if not v.groups)
    print(f"[skin] corgi verts {len(ob.data.vertices)}, unweighted {unweighted}")
    return unweighted


def bone_parent(obj, arm, bone):
    """Rigid bone parenting that keeps the object's world transform. Mesh origins are moved to
    their geometry centre first (the tongue sets its own root origin before calling this)."""
    bpy.context.view_layer.update()  # make pending location/rotation/scale edits visible
    if obj.type == "MESH" and obj.name not in ("tongue",) and obj.location.length < 1e-6:
        select_only(obj)
        bpy.ops.object.origin_set(type="ORIGIN_GEOMETRY", center="BOUNDS")
        bpy.context.view_layer.update()
    mw = obj.matrix_world.copy()
    obj.parent = arm
    obj.parent_type = "BONE"
    obj.parent_bone = bone
    bpy.context.view_layer.update()
    obj.matrix_world = mw


# --------------------------------------------------------------------------- accessories
class Surface:
    """Ray casts against the (rest-pose) corgi mesh for fitting accessories to the fur."""

    def __init__(self, ob):
        from mathutils.bvhtree import BVHTree
        self.bvh = BVHTree.FromObject(ob, bpy.context.evaluated_depsgraph_get())

    def hit(self, origin, direction):
        loc, nrm, _i, _d = self.bvh.ray_cast(Vector(origin), Vector(direction).normalized(), 5.0)
        return (loc, nrm) if loc is not None else (None, None)


def fit_ring(srf, centre, normal, segs=64, offset=0.012, rmax=0.3):
    """Fit a closed ring to the OUTER fur: rays cast inward in the ring plane, outliers (ears,
    stray tufts) removed with a circular median filter, then smoothed. Returns (points, outward
    directions, plane normal)."""
    n = Vector(normal).normalized()
    a = n.orthogonal().normalized()
    b = n.cross(a).normalized()
    c = Vector(centre)
    dirs, radii = [], []
    for i in range(segs):
        t = 2 * math.pi * i / segs
        d = math.cos(t) * a + math.sin(t) * b
        p, _ = srf.hit(c + d * 0.8, -d)
        r = (p - c).length if p is not None else None
        dirs.append(d)
        radii.append(r)
    known = [r for r in radii if r is not None]
    fallback = sorted(known)[len(known) // 2] if known else 0.15
    radii = [min(r if r is not None else fallback, rmax) for r in radii]
    med = [sorted(radii[(i + k) % segs] for k in range(-3, 4))[3] for i in range(segs)]
    for _ in range(3):
        med = [(med[i - 1] + 2 * med[i] + med[(i + 1) % segs]) / 4 for i in range(segs)]
    pts = [c + d * (r + offset) for d, r in zip(dirs, med)]
    return pts, dirs, n


def band_mesh(name, pts, outs, axis, width, thick, mat):
    """Closed soft band: rectangular cross-section (width along the plane normal, thickness
    outward) swept around the fitted ring."""
    bm = bmesh.new()
    rings = []
    for p, u in zip(pts, outs):
        hw = axis * (width / 2)
        rings.append([bm.verts.new(p - hw), bm.verts.new(p + hw), bm.verts.new(p + hw + u * thick), bm.verts.new(p - hw + u * thick)])
    for i in range(len(rings)):
        r0, r1 = rings[i], rings[(i + 1) % len(rings)]
        for k in range(4):
            bm.faces.new((r0[k], r0[(k + 1) % 4], r1[(k + 1) % 4], r1[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ob.data.materials.append(mat)
    sub = ob.modifiers.new("sub", "SUBSURF")
    sub.levels = 1
    select_only(ob)
    bpy.ops.object.modifier_apply(modifier="sub")
    for poly in ob.data.polygons:
        poly.use_smooth = True
    return ob


def band_on_surface(name, srf, centre, normal, width, thick, mat, offset=0.012, rmax=0.3):
    pts, outs, n = fit_ring(srf, centre, normal, offset=offset, rmax=rmax)
    return band_mesh(name, pts, outs, n, width, thick, mat), pts


def accessories(arm, ob, L, dims):
    srf = Surface(ob)
    eyes = L.get("eyes", {})
    nose = L.get("nose")
    made = []
    brass = material("goggle_frame", (0.48, 0.3, 0.16, 1), 0.45, 0.3)
    lens = material("goggle_lens", (0.55, 0.42, 0.95, 1), 0.12)
    strap = material("goggle_strap", (0.33, 0.2, 0.12, 1), 0.85)
    scarf_m = material("scarf", (0.62, 0.55, 0.92, 1), 0.9)
    satchel_m = material("satchel", (0.45, 0.28, 0.16, 1), 0.85)
    tongue_m = material("tongue", (0.95, 0.42, 0.55, 1), 0.45)
    lid_m = material("eyelid", (0.86, 0.56, 0.26, 1), 0.9)
    ez = max(e.z for e in eyes.values()) if eyes else 0.5

    # Goggles pushed up on the forehead (hero concept): lenses on the fur above the eyes,
    # facing out along the surface normal; strap shrink-wrapped around the head.
    gz = ez + 0.06
    lens_pts = []
    for side, sx in (("L", 1), ("R", -1)):
        p, nrm = srf.hit((sx * 0.05, -1.0, gz), (0, 1, 0))
        if p is None:
            continue
        nrm = (nrm + Vector((0, 0, 0.35))).normalized()
        c = p + nrm * 0.016
        lens_pts.append(c)
        rot = nrm.to_track_quat("Z", "Y").to_euler()
        bpy.ops.mesh.primitive_torus_add(major_radius=0.031, minor_radius=0.009, major_segments=28, minor_segments=10, location=c, rotation=rot)
        ring = bpy.context.object
        ring.name = f"goggle_ring_{side}"
        ring.data.materials.append(brass)
        bpy.ops.mesh.primitive_cylinder_add(radius=0.026, depth=0.006, vertices=28, location=c + nrm * 0.002, rotation=rot)
        glass = bpy.context.object
        glass.name = f"goggle_lens_{side}"
        glass.data.materials.append(lens)
        made += [ring, glass]
    if len(lens_pts) == 2:
        # bridge between the lenses
        mid = (lens_pts[0] + lens_pts[1]) / 2
        bpy.ops.mesh.primitive_cylinder_add(radius=0.006, depth=(lens_pts[0] - lens_pts[1]).length * 0.45, location=mid, rotation=(0, math.radians(90), 0))
        bridge = bpy.context.object
        bridge.name = "goggle_bridge"
        bridge.data.materials.append(brass)
        made.append(bridge)
    head_c = Vector((0, -0.15, gz))
    gstrap, _ = band_on_surface("goggle_strap", srf, head_c, (0, 0.3, 1), 0.02, 0.006, strap, offset=0.006, rmax=0.2)
    made.append(gstrap)
    for o in made:
        bone_parent(o, arm, "head")

    # Open-mouth grin (hero art): dark cavity behind the opened lips, and a modelled tongue
    # resting on the lower jaw, curling out over the lower lip and hanging down, a little to
    # the corgi's left like the key art.
    tongue = None
    m = L.get("mouth")
    if m is not None:
        x0, zc, lip = m["x0"], m["zc"], m["lip"]
        cav_m = material("mouth", (0.24, 0.07, 0.1, 1), 0.6)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=1.0, segments=24, ring_count=12, location=(x0, lip.y + 0.03, (zc + lip.z) / 2))
        cav = bpy.context.object
        cav.name = "mouth_cavity"
        cav.scale = (m["W"] * 0.9, 0.03, max(0.016, (zc - lip.z) * 0.62))
        cav.data.materials.append(cav_m)
        bone_parent(cav, arm, "head")
        pts = [
            Vector((x0, lip.y + 0.032, lip.z + 0.012)),        # inside, on the jaw floor
            Vector((x0 + 0.002, lip.y + 0.01, lip.z + 0.006)),  # over the teeth line
            Vector((x0 + 0.004, lip.y - 0.006, lip.z - 0.008)),  # rolling over the lower lip
            Vector((x0 + 0.008, lip.y - 0.012, lip.z - 0.03)),   # hanging
            Vector((x0 + 0.012, lip.y - 0.012, lip.z - 0.052)),  # tip
        ]
        tongue = tube_along("tongue", pts, [0.04, 0.046, 0.05, 0.048, 0.04], 0.012, tongue_m, groove=0.003)
        # Origin at the tongue ROOT (inside the mouth), matching the tongue bone's head: bone
        # scale/rotation then act about the root. (With the origin at the world origin, any
        # bone scale swung the tongue ~0.5 m about the feet: it "flew out" of the mouth.)
        bpy.context.scene.cursor.location = pts[0]
        select_only(tongue)
        bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
        bpy.context.scene.cursor.location = (0, 0, 0)
        select_only(arm)
        mode("EDIT")
        eb = arm.data.edit_bones["tongue"]
        eb.head, eb.tail = pts[0].copy(), pts[2].copy()
        eb.align_roll(Vector((0, 0, 1)))
        mode("OBJECT")
        bone_parent(tongue, arm, "tongue")

    # Eyelids: fur caps sitting just on each eye, bone-scaled shut for blink/wink.
    lids = []
    for side, sx in (("L", 1), ("R", -1)):
        e = eyes.get(side)
        if e is None:
            continue
        p, nrm = srf.hit((e.x, -1.0, e.z), (0, 1, 0))
        p = p if p is not None else e
        nrm = nrm if nrm is not None else Vector((0, -1, 0))
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.022, segments=16, ring_count=8, location=p - nrm * 0.004)
        lid = bpy.context.object
        lid.name = f"eyelid_{side}"
        lid.rotation_euler = nrm.to_track_quat("Z", "Y").to_euler()
        lid.scale = (1.0, 1.0, 0.6)
        lid.data.materials.append(lid_m)
        bone_parent(lid, arm, f"eyelid_{side}")
        lids.append(lid)

    # Scarf: band hugging the neck under the chin (chest/neck junction), plus a trailing tail.
    # neck junction plane: from under the chin (front) to behind the head (back)
    neck_c = Vector((0, -0.135, 0.40))
    scarf, ring_pts = band_on_surface("scarf_ring", srf, neck_c, (0, -0.43, 0.9), 0.05, 0.016, scarf_m, offset=0.01, rmax=0.26)
    bone_parent(scarf, arm, "neck")
    # Trailing tail from the back-left of the scarf, lying over the shoulder and back.
    s0 = max(ring_pts, key=lambda q: q.y + 0.6 * q.x) + Vector((0, 0, 0.01))
    pts = [s0]
    for k in range(1, 4):
        # trail back along the top of the back, drifting toward the spine (never off the flank)
        q = Vector((s0.x * (1 - 0.3 * k), s0.y + 0.075 * k, s0.z))
        hit, _ = srf.hit((q.x, q.y, 1.0), (0, 0, -1))
        q.z = (hit.z + 0.02) if hit is not None else q.z - 0.03 * k
        pts.append(q)
    bm = bmesh.new()
    rows = []
    for i, p in enumerate(pts):
        w = 0.035 - 0.006 * i
        rows.append((bm.verts.new(p + Vector((-w, 0, 0))), bm.verts.new(p + Vector((w, 0, 0)))))
    for a, b in zip(rows, rows[1:]):
        bm.faces.new((a[0], a[1], b[1], b[0]))
    # Scarf bones lie exactly along the fitted ribbon so it bends about the right pivots.
    select_only(arm)
    mode("EDIT")
    for i, name in enumerate(("scarf_1", "scarf_2", "scarf_3")):
        eb = arm.data.edit_bones[name]
        eb.use_connect = False
        eb.head, eb.tail = pts[i].copy(), pts[i + 1].copy()
        eb.align_roll(Vector((0, 0, 1)))
    for name in ("scarf_2", "scarf_3"):
        arm.data.edit_bones[name].use_connect = True
    mode("OBJECT")
    me = bpy.data.meshes.new("scarf_tail")
    bm.to_mesh(me)
    bm.free()
    tail = bpy.data.objects.new("scarf_tail", me)
    bpy.context.scene.collection.objects.link(tail)
    tail.data.materials.append(scarf_m)
    sol = tail.modifiers.new("thick", "SOLIDIFY")
    sol.thickness = 0.008
    sub = tail.modifiers.new("sub", "SUBSURF")
    sub.levels = 2
    select_only(tail)
    bpy.ops.object.modifier_apply(modifier="thick")
    bpy.ops.object.modifier_apply(modifier="sub")
    names = ["chest", "scarf_1", "scarf_2", "scarf_3"]
    for g in names:
        tail.vertex_groups.new(name=g)
    for v in tail.data.vertices:
        t = max(0.0, min(1.0, (v.co.y - s0.y) / 0.225))
        seg = min(2.999, t * 3)
        i = int(seg)
        f = seg - i
        tail.vertex_groups[names[i]].add([v.index], 1 - f, "REPLACE")
        tail.vertex_groups[names[i + 1]].add([v.index], f, "REPLACE")
    tail.parent = arm
    tail.modifiers.new("armature", "ARMATURE").object = arm

    # Satchel resting on the back behind the shoulders (never over the paws or board), with a
    # strap shrink-wrapped around the chest.
    p, nrm = srf.hit((0.0, 0.11, 1.0), (0, 0, -1))
    bag_c = p + nrm * 0.03 if p is not None else Vector((0, 0.11, 0.37))
    bpy.ops.mesh.primitive_cube_add(size=1, location=bag_c)
    bag = bpy.context.object
    bag.name = "satchel"
    bag.scale = (0.12, 0.08, 0.05)
    bag.rotation_euler = (nrm if nrm is not None else Vector((0, 0, 1))).to_track_quat("Z", "Y").to_euler()
    bev = bag.modifiers.new("bev", "BEVEL")
    bev.width, bev.segments = 0.014, 3
    select_only(bag)
    bpy.ops.object.transform_apply(scale=True)
    bpy.ops.object.modifier_apply(modifier="bev")
    bag.data.materials.append(satchel_m)
    bone_parent(bag, arm, "spine")
    # (No body strap: a thin strap down the flank read as stray sticks against the board.)
    out = made + ([tongue] if tongue else []) + lids + [scarf, tail, bag]
    if m is not None:
        out.append(cav)
    # Object names must never equal bone names: three.js binds animation tracks by node name
    # and GLTFLoader renames duplicates, so a mesh called "tongue" would steal the tongue
    # bone's tracks (the tongue flew off the mouth in game).
    bone_names = {b.name for b in arm.data.bones}
    for o in out:
        o.name = "acc_" + o.name
        assert o.name not in bone_names
    return out


# --------------------------------------------------------------------------- clips
class Clip:
    """Keyframe helper for the authoring controls (body bones + IK targets)."""

    def __init__(self, arm, name, frames):
        self.arm, self.name, self.frames = arm, name, frames
        self.action = bpy.data.actions.new(name + "_ctrl")
        arm.animation_data_create()
        arm.animation_data.action = self.action
        for pb in arm.pose.bones:
            pb.location = (0, 0, 0)
            pb.rotation_euler = (0, 0, 0)
            pb.scale = (1, 1, 1)
            for con in pb.constraints:  # IK on by default (a clip may switch a leg to FK)
                con.influence = 1.0
        # Defaults keyed in every clip: eyelids open (scaled away), tongue OUT (happy blep,
        # the default look requested for the hero corgi).
        for f in (1, frames):
            for b, sc in (("eyelid_L", 0.05), ("eyelid_R", 0.05), ("tongue", 1.0)):
                pb = arm.pose.bones[b]
                pb.scale = (sc, sc, sc)
                pb.keyframe_insert("scale", frame=f)

    def key(self, f, bone, rot=None, loc=None, scale=None):
        pb = self.arm.pose.bones[bone]
        if rot is not None:
            pb.rotation_euler = tuple(D(a) for a in rot)
            pb.keyframe_insert("rotation_euler", frame=f)
        if loc is not None:
            pb.location = loc
            pb.keyframe_insert("location", frame=f)
        if scale is not None:
            pb.scale = scale
            pb.keyframe_insert("scale", frame=f)

    def hold(self, bone, rot=None, loc=None, scale=None):
        for f in (1, self.frames):
            self.key(f, bone, rot, loc, scale)

    def bake(self):
        """Bake IK/constraints to plain FK keys on deform bones; drop control bones' keys."""
        arm = self.arm
        select_only(arm)
        mode("POSE")
        bpy.ops.pose.select_all(action="SELECT")
        bpy.ops.nla.bake(frame_start=1, frame_end=self.frames, only_selected=True, visual_keying=True,
                         clear_constraints=False, use_current_action=False, bake_types={"POSE"})
        baked = arm.animation_data.action
        baked.name = self.name
        baked.use_fake_user = True
        # Keep only deform-bone channels (exported); control bones are authoring-only.
        deform = {b.name for b in arm.data.bones if b.use_deform}
        for fc in list(fcurves_of(baked)):
            path = fc.data_path
            if path.startswith('pose.bones["'):
                bname = path.split('"')[1]
                if bname not in deform:
                    remove_fcurve(baked, fc)
        mode("OBJECT")
        arm.animation_data.action = None
        bpy.data.actions.remove(self.action)
        return baked


def fcurves_of(action):
    if hasattr(action, "fcurves") and action.fcurves is not None:
        return list(action.fcurves)
    out = []  # Blender 4.4+/5.x layered actions
    for layer in action.layers:
        for strip_ in layer.strips:
            for bag in strip_.channelbags:
                out += list(bag.fcurves)
    return out


def remove_fcurve(action, fc):
    if hasattr(action, "fcurves") and action.fcurves is not None and fc in list(action.fcurves):
        action.fcurves.remove(fc)
        return
    for layer in action.layers:
        for strip_ in layer.strips:
            for bag in strip_.channelbags:
                if fc in list(bag.fcurves):
                    bag.fcurves.remove(fc)
                    return


IKS = [f"ik_{p}_{s}" for p in ("front", "rear") for s in ("L", "R")]


def ik(left=0.0, fwd=0.0, up=0.0):
    """IK target offset in rider terms -> IK bone local axes (x = world -X, y = forward, z = up)."""
    return (-left, fwd, up)


def body(left=0.0, fwd=0.0, up=0.0):
    """Body bone (pelvis) offset in rider terms -> local axes (x = world -X, y = forward, z = up)."""
    return (-left, fwd, up)


def author_clips(arm):
    """In-place clips (spec §7). Paws stay planted through IK unless a clip lifts them."""
    clips = []

    def idle_base(c, f, breath=0.0, ears=0.0):
        c.key(f, "chest", rot=(breath * 2, 0, 0))
        c.key(f, "head", rot=(-3 + breath * 3, 0, 0))
        c.key(f, "ear_L", rot=(ears, 0, 0))
        c.key(f, "ear_R", rot=(ears * 0.6, 0, 0))

    # idle: breathing, ear twitch, slow tail wag (2 s loop)
    c = Clip(arm, "idle", 60)
    for f, b, e in ((1, 0, 0), (30, 1, 4), (45, 0.5, -6), (60, 0, 0)):
        idle_base(c, f, b, e)
        c.key(f, "pelvis", loc=(0, 0, 0.004 * b))
    for f, w in ((1, -18), (15, 18), (30, -18), (45, 18), (60, -18)):
        c.key(f, "tail_1", rot=(0, 0, w))
    clips.append(c.bake())

    # crouch (held pose) and extend (stand tall): body lowers/raises, paws planted
    c = Clip(arm, "crouch", 10)
    c.hold("pelvis", loc=(0, 0, -0.06), rot=(4, 0, 0))
    c.hold("chest", rot=(-6, 0, 0))
    c.hold("head", rot=(10, 0, 0))
    c.hold("ear_L", rot=(-12, 0, 0))
    c.hold("ear_R", rot=(-12, 0, 0))
    clips.append(c.bake())
    c = Clip(arm, "extend", 10)
    c.hold("pelvis", loc=(0, 0, 0.025), rot=(-3, 0, 0))
    c.hold("chest", rot=(4, 0, 0))
    c.hold("head", rot=(-8, 0, 0))
    clips.append(c.bake())

    # push (14 f = 0.47 s, matches the 0.45 s push cadence): right hind paw lifts, reaches
    # out and down past the deck edge to the ground (deck top is 0.11 m up), sweeps back
    # while in contact, then returns to its spot on the deck.
    c = Clip(arm, "push", 14)
    # Push (14 f = 0.47 s, matches the 0.45 s cadence). The pushing hind leg is FK for this
    # clip (IK off): a big stroke sweeping the paw behind the hip flips an IK knee through its
    # singular point. Hips drop and roll toward the pushing (right) side so the short leg
    # reaches past the deck edge. Leg local axes: +X rot = swing forward, -Z rot = out right.
    for con_bone in ("rear_lower_R", "rear_paw_R"):
        for con in arm.pose.bones[con_bone].constraints:
            con.influence = 0.0
            con.keyframe_insert("influence", frame=1)
            con.keyframe_insert("influence", frame=14)
    for f, (swing, out, knee, paw) in ((1, (0, 0, 0, 0)), (3, (24, -14, -25, 15)), (5, (20, -30, 14, -5)),
                                       (9, (-32, -30, 10, -10)), (12, (-12, -14, -28, 20)), (14, (0, 0, 0, 0))):
        c.key(f, "rear_upper_R", rot=(swing, 0, out))
        c.key(f, "rear_lower_R", rot=(knee, 0, 0))
        c.key(f, "rear_paw_R", rot=(paw, 0, 0))
    for f, roll, dz in ((1, 0, 0), (4, 7, -0.03), (9, 11, -0.045), (12, 5, -0.02), (14, 0, 0)):
        c.key(f, "pelvis", rot=(0, roll, 0), loc=(0, 0, dz))  # +roll = lean right (pushing side)
        c.key(f, "chest", rot=(-3 * (dz / -0.045), 0, 0))
    clips.append(c.bake())

    # carve_L / carve_R: whole body leans into the turn, head looks into it
    for name, s in (("carve_L", 1), ("carve_R", -1)):
        c = Clip(arm, name, 10)
        c.hold("pelvis", rot=(0, -10 * s, 4 * s), loc=body(left=0.015 * s, up=-0.01))
        c.hold("chest", rot=(0, -6 * s, 6 * s))
        c.hold("head", rot=(0, -6 * s, 14 * s))
        c.hold("ear_L", rot=(0, 0, -8 * s))
        c.hold("ear_R", rot=(0, 0, -8 * s))
        c.hold("tail_1", rot=(0, 0, -20 * s))
        clips.append(c.bake())

    # ollie: prep (deep crouch), air (paws tuck up under the body), land (absorb)
    c = Clip(arm, "ollie_prep", 8)
    c.hold("pelvis", loc=(0, 0, -0.08), rot=(8, 0, 0))
    c.hold("chest", rot=(-10, 0, 0))
    c.hold("head", rot=(14, 0, 0))
    c.hold("ear_L", rot=(-20, 0, 0))
    c.hold("ear_R", rot=(-20, 0, 0))
    clips.append(c.bake())
    c = Clip(arm, "ollie_air", 10)
    for b in IKS:
        c.hold(b, loc=ik(up=0.06))
    c.hold("pelvis", loc=(0, 0, 0.02), rot=(-6, 0, 0))
    c.hold("head", rot=(-10, 0, 0))
    c.hold("ear_L", rot=(-25, 0, -10))
    c.hold("ear_R", rot=(-25, 0, 10))
    c.hold("tail_1", rot=(30, 0, 0))
    c.hold("scarf_1", rot=(20, 0, 0))
    clips.append(c.bake())
    c = Clip(arm, "land", 12)
    for f, z, p in ((1, -0.07, 8), (5, -0.04, 4), (12, 0, 0)):
        c.key(f, "pelvis", loc=(0, 0, z), rot=(p, 0, 0))
        c.key(f, "chest", rot=(-p, 0, 0))
        c.key(f, "head", rot=(p * 1.2, 0, 0))
        c.key(f, "ear_L", rot=(-2 * p, 0, 0))
        c.key(f, "ear_R", rot=(-2 * p, 0, 0))
    clips.append(c.bake())

    # flip_tuck: paws pulled high (board flips underneath), spin_lean: twist into the spin
    c = Clip(arm, "flip_tuck", 10)
    for b in IKS:
        c.hold(b, loc=ik(up=0.11))
    c.hold("pelvis", loc=(0, 0, 0.04), rot=(-4, 0, 0))
    c.hold("head", rot=(20, 0, 0))
    c.hold("ear_L", rot=(-30, 0, -15))
    c.hold("ear_R", rot=(-30, 0, 15))
    clips.append(c.bake())
    c = Clip(arm, "spin_lean", 10)
    c.hold("chest", rot=(0, 0, 18))
    c.hold("head", rot=(0, 0, 25))
    c.hold("pelvis", rot=(0, 0, -6), loc=(0, 0, -0.02))
    c.hold("tail_1", rot=(0, 0, -30))
    clips.append(c.bake())

    # grind: low balanced stance, front paws spread a touch, tail as counterweight
    c = Clip(arm, "grind", 20)
    for f, w in ((1, -6), (10, 6), (20, -6)):
        c.key(f, "pelvis", loc=(0, 0, -0.05), rot=(5, w * 0.4, 0))
        c.key(f, "chest", rot=(-6, -w * 0.5, 0))
        c.key(f, "tail_1", rot=(0, 0, w * 3))
        c.key(f, "head", rot=(8, 0, -w))
    clips.append(c.bake())

    # manual (tail manual): weight back over the hind paws, front paws lift off the deck
    c = Clip(arm, "manual", 20)
    for f, b in ((1, 0), (10, 3), (20, 0)):
        c.key(f, "pelvis", loc=(0, 0, -0.035), rot=(12 + b, 0, 0))  # rear back, nose up
        c.key(f, "chest", rot=(4, 0, 0))
        c.key(f, "head", rot=(-6 - b, 0, 0))
        c.key(f, "ik_front_L", loc=ik(up=0.07 + 0.01 * b))
        c.key(f, "ik_front_R", loc=ik(up=0.07 + 0.01 * b))
    clips.append(c.bake())

    # wobble: quick side-to-side rebalancing
    c = Clip(arm, "wobble", 24)
    for f, s in ((1, 0), (6, 1), (12, -1), (18, 0.6), (24, 0)):
        c.key(f, "pelvis", rot=(0, 6 * s, 0))
        c.key(f, "chest", rot=(0, -6 * s, 0))
        c.key(f, "head", rot=(0, 0, 9 * s))
        c.key(f, "tail_1", rot=(0, 0, 22 * s))
        c.key(f, "ear_L", rot=(0, 0, 10 * s))
        c.key(f, "ear_R", rot=(0, 0, 10 * s))
    clips.append(c.bake())

    # tumble: comedic roll (body curls), recovery: shake off
    c = Clip(arm, "tumble", 24)
    for f, r in ((1, 0), (12, 22), (24, 0)):
        c.key(f, "chest", rot=(-r, 0, r))
        c.key(f, "head", rot=(r, 0, -r))
        for b in IKS:
            c.key(f, b, loc=ik(up=0.08 * r / 25))
        c.key(f, "eyelid_L", scale=(1, 1, 1))  # eyes squeezed shut while tumbling
        c.key(f, "eyelid_R", scale=(1, 1, 1))
    clips.append(c.bake())
    c = Clip(arm, "recovery", 30)
    for f, s in ((1, 0), (6, 1), (11, -1), (16, 0.8), (21, -0.5), (26, 0.2), (30, 0)):
        c.key(f, "chest", rot=(0, 0, 9 * s))
        c.key(f, "head", rot=(0, 0, 16 * s))
        c.key(f, "ear_L", rot=(0, 0, 18 * s))
        c.key(f, "ear_R", rot=(0, 0, 18 * s))
    clips.append(c.bake())

    # celebrate (signature): wink, blep, front paw wave, tail wiggle
    c = Clip(arm, "celebrate", 36)
    for f, s in ((1, 0), (6, 1), (12, -1), (18, 1), (24, -1), (30, 1), (36, 0)):
        c.key(f, "tail_1", rot=(0, 0, 30 * s))
        lift = {1: 0.0, 6: 0.09, 36: 0.0}.get(f, 0.12)
        c.key(f, "ik_front_L", loc=ik(left=0.03 * s if lift else 0, fwd=0.04 if lift else 0, up=lift))
        c.key(f, "head", rot=(-6, 0, 8 * s))
    # wink (right eye) through the wave, like the hero art
    for f, sc in ((1, 0.05), (6, 1), (28, 1), (33, 0.05)):
        c.key(f, "eyelid_R", scale=(sc, sc, sc))
    for f, sc in ((1, 1.0), (12, 1.2), (24, 1.2), (36, 1.0)):
        c.key(f, "tongue", scale=(sc, sc, sc))
    clips.append(c.bake())

    # blink and pant (layered expression loops)
    c = Clip(arm, "blink", 8)
    for f, sc in ((1, 0.05), (3, 1), (5, 1), (8, 0.05)):
        for side in ("L", "R"):
            c.key(f, f"eyelid_{side}", scale=(sc, sc, sc))
    clips.append(c.bake())
    c = Clip(arm, "pant", 16)
    for f, o in ((1, 0), (8, 1), (16, 0)):
        c.key(f, "jaw", rot=(-6 * o, 0, 0))
        c.key(f, "tongue", scale=(1, 1, 1))
        c.key(f, "chest", rot=(1.5 * o, 0, 0))
    clips.append(c.bake())
    return clips


# --------------------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS
    ob, scale = import_and_normalise(SRC)
    L = landmarks(ob)
    closed = ob.copy()
    closed.data = ob.data.copy()
    closed.name = "closed_mouth_source"
    mouth = open_mouth(ob, L)
    L["mouth"] = mouth
    arm, dims = build_armature(ob, L)
    # Expression/accessory bones must not pull body weights (a blink would collapse the face).
    extra = [b for b in arm.data.bones if b.name.startswith(("eyelid_", "tongue", "scarf_"))]
    for b in extra:
        b.use_deform = False
    unweighted = skin(ob, arm, closed)
    for b in extra:
        b.use_deform = True
    acc = accessories(arm, ob, L, dims)
    clips = author_clips(arm)
    # Authoring constraints are baked into the clips; mute them so export sampling (and the
    # saved .blend) plays the baked FK keys rather than re-solving IK to idle targets.
    for pb in arm.pose.bones:
        for con in pb.constraints:
            con.mute = True

    # Rest pose: tongue and eyelids hidden (scaled) — set as the armature's default via a
    # tiny 'rest' action the runtime plays as the base layer.
    os.makedirs(OUT_DIR, exist_ok=True)
    # Runtime texture budget (spec §7: 1-2k): downscale the Tripo 4k albedo to 2k.
    for img in bpy.data.images:
        if img.size[0] > 2048:
            img.scale(2048, 2048)
    for o in bpy.context.view_layer.objects:
        o.select_set(o == arm or o.parent == arm or o == ob)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB, export_format="GLB", use_selection=True,
        export_animations=True, export_animation_mode="ACTIONS", export_def_bones=True,
        export_force_sampling=True, export_frame_step=1, export_skins=True, export_all_influences=False,
        export_image_format="JPEG", export_jpeg_quality=88, export_texcoords=True, export_normals=True,
        export_materials="EXPORT", export_extras=True, export_yup=True, export_apply=False,
    )
    bones = [b.name for b in arm.data.bones if b.use_deform]
    paws = {k: [round(v.x, 4), round(v.z, 4), round(-v.y, 4)] for k, v in L["paws"].items()}  # runtime coords
    manifest = {
        "source": "Tripo text-to-3D task ae394fa0 (variant a) + Blender rig/accessories/clips",
        "units": "metres, Y-up, +Z forward (runtime); origin = between the paws on the standing plane",
        "scale_from_tripo": round(scale, 4),
        "height": round(L["H"], 4),
        "triangles": sum(len(o.data.polygons) for o in [ob]),
        "bones": bones,
        "clips": [c.name for c in clips],
        "fps": FPS,
        "paw_contacts": paws,
        "accessories": [o.name for o in acc],
        "unweighted_vertices": unweighted,
    }
    json.dump(manifest, open(OUT_MANIFEST, "w"), indent=1)
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    print("[build_corgi] clips", manifest["clips"])
    print("[build_corgi] bones", len(bones), "unweighted", unweighted, "wrote", OUT_GLB)


if __name__ == "__main__":
    main()
    sys.exit(0)
