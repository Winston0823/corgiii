"""
Corgi Skate — painterly visual benchmark scene (spec §9 / P4).

Builds a small locked-camera benchmark in Blender: ground, painted quarter-pipe ramp,
stone arch (bevelled, UV-unwrapped, cavity/AO baked to vertex colours), rocks, a material
sphere and a foliage bush made of alpha cards with spherical custom normals. Runtime
materials are assigned by the `material` custom property (glTF extras).

Run:  .venv-blender/bin/python assets-source/blender/build_bench.py
Out:  public/assets/bench/bench.glb, assets-source/blender/bench.blend
"""
import math
import os
import random
import sys

import bpy  # must be imported before bmesh when running as a module
import bmesh
from mathutils import Vector, noise

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_GLB = os.path.join(ROOT, "public", "assets", "bench", "bench.glb")
OUT_BLEND = os.path.join(ROOT, "assets-source", "blender", "bench.blend")
rng = random.Random(7)


def link(ob, material, smooth=True):
    bpy.context.scene.collection.objects.link(ob)
    ob["material"] = material
    if smooth and ob.type == "MESH":
        for p in ob.data.polygons:
            p.use_smooth = True
    return ob


def select_only(ob):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


def apply_mods(ob):
    select_only(ob)
    for m in list(ob.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def smart_uv(ob, angle=66):
    select_only(ob)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=0.02)
    bpy.ops.object.mode_set(mode="OBJECT")


def bake_cavity(ob):
    """Cheap AO/cavity bake into a colour attribute (glTF COLOR_0)."""
    select_only(ob)
    bpy.ops.object.mode_set(mode="VERTEX_PAINT")
    bpy.ops.paint.vertex_color_dirt(blur_strength=1.0, blur_iterations=2, clean_angle=math.radians(180), dirt_angle=0.0, dirt_only=False)
    bpy.ops.object.mode_set(mode="OBJECT")


def ground():
    me = bpy.data.meshes.new("ground")
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, radius=16, segments=64)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("VIS_ground", me)
    link(ob, "grass", smooth=False)
    smart_uv(ob)


def ramp():
    # Quarter pipe: 2 m radius, 2.4 m wide, facing +Y (Blender) = -Z runtime.
    R, W, segs = 2.0, 2.4, 24
    bm = bmesh.new()
    prof = [(R * math.sin(math.radians(90 * i / segs)), R * (1 - math.cos(math.radians(90 * i / segs)))) for i in range(segs + 1)]
    prof += [(R + 0.6, R), (R + 0.6, 0.0)]
    left = [bm.verts.new((-W / 2, b, z)) for b, z in prof]
    right = [bm.verts.new((W / 2, b, z)) for b, z in prof]
    for i in range(len(prof) - 1):
        bm.faces.new((left[i], right[i], right[i + 1], left[i + 1]))
    bm.faces.new(left)
    bm.faces.new(list(reversed(right)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("ramp")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("VIS_ramp", me)
    ob.location = (-3.6, 3.4, 0)
    link(ob, "paintedConcrete")
    select_only(ob)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35))
    smart_uv(ob)


def arch():
    """Stone arch: two pillars and a semicircular span, bevelled, cavity-baked."""
    bm = bmesh.new()
    span, pillar_h, thick, depth = 3.0, 2.2, 0.55, 0.7
    r_in = span / 2
    r_out = r_in + thick
    segs = 16
    # 2D outline (x, z) of the arch face, then extrude in y
    outline = [(-r_out, 0.0), (-r_in, 0.0), (-r_in, pillar_h)]
    outline += [(-r_in * math.cos(math.pi * i / segs), pillar_h + r_in * math.sin(math.pi * i / segs)) for i in range(1, segs)]
    outline += [(r_in, pillar_h), (r_in, 0.0), (r_out, 0.0), (r_out, pillar_h)]
    outline += [(r_out * math.cos(math.pi * i / segs), pillar_h + r_out * math.sin(math.pi * i / segs)) for i in range(1, segs)]
    outline += [(-r_out, pillar_h)]
    vs = [bm.verts.new((x, -depth / 2, z)) for x, z in outline]
    face = bm.faces.new(vs)
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    moved = [e for e in ext["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=moved, vec=(0, depth, 0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    me = bpy.data.meshes.new("arch")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("VIS_arch", me)
    ob.location = (2.6, 6.0, 0)
    ob.rotation_euler = (0, 0, math.radians(18))
    link(ob, "stone")
    bev = ob.modifiers.new("bevel", "BEVEL")
    bev.width, bev.segments, bev.limit_method = 0.06, 2, "ANGLE"
    rem = ob.modifiers.new("remesh_detail", "SUBSURF")
    rem.levels, rem.subdivision_type = 1, "SIMPLE"
    apply_mods(ob)
    # Hand-hewn irregularity: low-frequency noise along normals.
    for v in ob.data.vertices:
        n = noise.noise(v.co * 1.7)
        v.co += v.normal * n * 0.045
    smart_uv(ob)
    bake_cavity(ob)


def rock(name, loc, scale):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
    seed = Vector((rng.random() * 10, rng.random() * 10, rng.random() * 10))
    for v in bm.verts:
        v.co *= 1.0 + 0.28 * noise.noise(v.co * 1.3 + seed) + 0.08 * noise.noise(v.co * 4 + seed)
        v.co.z *= 0.65
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("VIS_" + name, me)
    ob.location, ob.scale = loc, (scale, scale, scale)
    link(ob, "stone")
    apply_mods(ob)
    smart_uv(ob)
    bake_cavity(ob)


def sphere():
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=24, radius=0.7)
    me = bpy.data.meshes.new("sphere")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("VIS_sphere", me)
    ob.location = (-0.6, 1.8, 0.7)
    link(ob, "paintedPink")
    smart_uv(ob)


def bush(name, loc, radius, cards):
    """Alpha foliage cards with custom normals pointing away from the bush centre."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    centre = Vector((0, 0, radius * 0.8))
    for _ in range(cards):
        c = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-0.3, 1))).normalized() * radius * rng.uniform(0.2, 0.75) + centre
        size = radius * rng.uniform(0.7, 1.0)
        a = rng.uniform(0, math.pi)
        t = Vector((math.cos(a), math.sin(a), 0)) * size / 2
        up = Vector((0, 0, size / 2))
        quad = [bm.verts.new(c - t - up), bm.verts.new(c + t - up), bm.verts.new(c + t + up), bm.verts.new(c - t + up)]
        f = bm.faces.new(quad)
        for loop, (u, v) in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
            loop[uv].uv = (u, v)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    normals = []
    for loop in me.loops:
        p = me.vertices[loop.vertex_index].co
        normals.append(((p - centre) + Vector((0, 0, radius * 0.6))).normalized())
    me.normals_split_custom_set(normals)
    ob = bpy.data.objects.new("VIS_" + name, me)
    ob.location = loc
    link(ob, "foliage", smooth=False)
    return ob


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ground()
    ramp()
    arch()
    # NOTE: Blender +Y = runtime -Z (glTF Y-up conversion).
    rock("rock_a", (5.2, 2.4, 0.1), 0.7)
    rock("rock_b", (-1.2, 5.6, 0.05), 0.45)
    rock("rock_c", (5.9, 4.6, 0.0), 0.35)
    sphere()
    bush("bush", (0, 0, 0), 0.9, 16)  # instanced at runtime
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    for o in bpy.context.view_layer.objects:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB, export_format="GLB", use_selection=True, export_extras=True, export_yup=True,
        export_apply=True, export_materials="NONE", export_normals=True, export_texcoords=True,
        export_vertex_color="ACTIVE", export_all_vertex_colors=False,
    )
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    tris = sum(len(o.data.loop_triangles) for o in bpy.context.scene.objects if o.type == "MESH" and (o.data.calc_loop_triangles() or True))
    print(f"[build_bench] wrote {OUT_GLB} ({tris} tris) and {OUT_BLEND}")


if __name__ == "__main__":
    main()
    sys.exit(0)
