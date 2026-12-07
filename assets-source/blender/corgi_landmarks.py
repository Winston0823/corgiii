"""
Stage 1 of the corgi build: import the chosen Tripo mesh, orient it (head toward Blender -Y,
which is runtime +Z), scale so the paw footprint fits the board stance, and find anatomical
landmarks used by the rig: paws, body centre line, head, ears, tail, eyes and nose (from the
dark texels of the albedo). Imported by build_corgi.py; can also run alone to print them.
"""
import math

import bpy
import bmesh
from mathutils import Matrix, Vector

# Target stance: front and rear paw pairs 0.36 m apart (board sockets at z = +-0.18 m).
PAW_SPACING = 0.36


def import_and_normalise(path):
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for o in bpy.context.view_layer.objects:
        o.select_set(o in meshes)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.parent = None
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in list(bpy.context.scene.objects):
        if o.type == "EMPTY":
            bpy.data.objects.remove(o)
    ob.name = "VIS_corgi"
    me = ob.data
    V = [v.co.copy() for v in me.vertices]

    # Long axis = largest horizontal extent; head end = the end holding the highest points (ears).
    xs, ys, zs = [v.x for v in V], [v.y for v in V], [v.z for v in V]
    long_x = (max(xs) - min(xs)) >= (max(ys) - min(ys))
    zmax = max(zs)
    tops = [v for v in V if v.z > zmax - 0.12 * (zmax - min(zs))]
    along = (lambda v: v.x) if long_x else (lambda v: v.y)
    mid = (max(map(along, V)) + min(map(along, V))) / 2
    head_positive = sum(along(v) for v in tops) / len(tops) > mid
    # Rotate so the head points to -Y (Blender), i.e. +Z at runtime.
    if long_x:
        ang = math.radians(-90) if head_positive else math.radians(90)  # +X -> -Y, -X -> -Y
    else:
        ang = math.radians(180) if head_positive else 0.0
    me.transform(Matrix.Rotation(ang, 4, "Z"))
    me.update()

    # Paws: lowest vertices, clustered into front/back x left/right.
    V = [v.co.copy() for v in me.vertices]
    zmin = min(v.z for v in V)
    feet = [v for v in V if v.z < zmin + 0.045 * (zmax - zmin)]
    cy = sum(v.y for v in feet) / len(feet)
    cx = sum(v.x for v in feet) / len(feet)
    quad = {}
    for v in feet:
        key = ("F" if v.y < cy else "R") + ("L" if v.x > cx else "R")  # +X = left of a -Y facing dog
        quad.setdefault(key, []).append(v)
    paws = {k: sum(vs, Vector()) / len(vs) for k, vs in quad.items()}
    spacing = abs(((paws["FL"] + paws["FR"]) / 2).y - ((paws["RL"] + paws["RR"]) / 2).y)
    s = PAW_SPACING / spacing
    centre = sum(paws.values(), Vector()) / 4
    me.transform(Matrix.Translation(Vector((-centre.x, -centre.y, -zmin))))
    me.transform(Matrix.Scale(s, 4))
    me.update()
    return ob, s


def landmarks(ob):
    me = ob.data
    V = [v.co.copy() for v in me.vertices]
    zs = [v.z for v in V]
    zmax = max(zs)
    H = zmax
    feet = [v for v in V if v.z < 0.045 * H]
    cy = sum(v.y for v in feet) / len(feet)
    quad = {}
    for v in feet:
        quad.setdefault(("F" if v.y < cy else "R") + ("L" if v.x > 0 else "R"), []).append(v)
    paws = {k: sum(vs, Vector()) / len(vs) for k, vs in quad.items()}
    front_y = (paws["FL"].y + paws["FR"].y) / 2
    rear_y = (paws["RL"].y + paws["RR"].y) / 2

    def slice_z(y, half=0.025, xw=0.06):
        zz = sorted(v.z for v in V if abs(v.y - y) < half and abs(v.x) < xw)
        return (zz[0], zz[int(len(zz) * 0.97)]) if zz else (0.1, 0.3)

    # Body centre line at shoulders and hips (exclude legs: use the top half of the slice).
    sh_lo, sh_hi = slice_z(front_y)
    hp_lo, hp_hi = slice_z(rear_y)
    ymin, ymax = min(v.y for v in V), max(v.y for v in V)
    # Head: vertices forward of the front paws and above the shoulder centre.
    head_pts = [v for v in V if v.y < front_y - 0.02 and v.z > (sh_lo + sh_hi) / 2]
    head_c = sum(head_pts, Vector()) / max(1, len(head_pts))
    # Ears: highest points left/right of centre.
    ears = {}
    for side, sign in (("L", 1), ("R", -1)):
        pts = [v for v in V if sign * v.x > 0.01 and v.y < front_y + 0.12]
        tip = max(pts, key=lambda v: v.z)
        ears[side] = tip
    # Tail: rear-most points above the hip centre.
    tail_pts = [v for v in V if v.y > ymax - 0.06 and v.z > (hp_lo + hp_hi) / 2]
    tail_tip = sum(tail_pts, Vector()) / max(1, len(tail_pts))
    face = dark_features(ob, front_y + 0.04, min_z=(sh_lo + sh_hi) / 2)
    return {
        "H": H, "paws": paws, "front_y": front_y, "rear_y": rear_y,
        "shoulder": (sh_lo, sh_hi), "hip": (hp_lo, hp_hi), "ymin": ymin, "ymax": ymax,
        "head": head_c, "ears": ears, "tail_tip": tail_tip, **face,
    }


def dark_features(ob, front_y, min_z=0.0):
    """Eyes and nose from dark texels: sample the albedo at each face corner of the head."""
    me = ob.data
    img = None
    for m in me.materials:
        if m and m.use_nodes:
            for n in m.node_tree.nodes:
                if n.type == "TEX_IMAGE" and n.image:
                    img = n.image
    if img is None:
        return {}
    w, h = img.size
    px = img.pixels[:]
    uv = me.uv_layers.active.data
    dark = []
    for poly in me.polygons:
        c = poly.center
        if c.y > front_y or c.z < min_z:  # head only (excludes paw pads)
            continue
        u, v = sum((uv[i].uv for i in poly.loop_indices), Vector((0, 0))) / poly.loop_total
        x, y = int(min(w - 1, max(0, u * w))), int(min(h - 1, max(0, v * h)))
        o = (y * w + x) * 4
        lum = 0.2126 * px[o] + 0.7152 * px[o + 1] + 0.0722 * px[o + 2]
        if lum < 0.12:
            dark.append(c.copy())
    if not dark:
        return {}
    nose = min(dark, key=lambda c: c.y)  # most forward dark point
    eyes = {}
    for side, sign in (("L", 1), ("R", -1)):
        pts = [c for c in dark if sign * c.x > 0.015 and c.z > nose.z + 0.005]
        if pts:
            eyes[side] = sum(pts, Vector()) / len(pts)
    return {"nose": nose, "eyes": eyes}


if __name__ == "__main__":
    import sys
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ob, s = import_and_normalise(sys.argv[-1])
    L = landmarks(ob)
    print("[scale]", round(s, 4))
    for k, v in L.items():
        print("[lm]", k, v)
