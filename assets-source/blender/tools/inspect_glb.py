"""Import a GLB, print stats (dims, tris, loose parts, textures) and render a 4-view
turntable with Cycles (CPU). Usage: python inspect_glb.py in.glb out.png"""
import math, sys
import bpy
import bmesh
from mathutils import Vector

src, out = sys.argv[-2], sys.argv[-1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
deps = bpy.context.evaluated_depsgraph_get()
mn = Vector((1e9, 1e9, 1e9)); mx = -mn
tris = 0
for o in meshes:
    for v in o.data.vertices:
        w = o.matrix_world @ v.co
        mn = Vector(map(min, mn, w)); mx = Vector(map(max, mx, w))
    o.data.calc_loop_triangles(); tris += len(o.data.loop_triangles)
    bm = bmesh.new(); bm.from_mesh(o.data)
    parts = len(bmesh.ops.find_doubles(bm, verts=bm.verts, dist=0)["targetmap"])  # placeholder
    bm.free()
    imgs = [n.image.name + f" {n.image.size[0]}x{n.image.size[1]}" for m in o.data.materials if m and m.use_nodes for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image]
    nonmanifold = 0
    bm = bmesh.new(); bm.from_mesh(o.data)
    nonmanifold = sum(1 for e in bm.edges if not e.is_manifold)
    # loose parts
    seen, parts = set(), 0
    for v in bm.verts:
        if v.index in seen: continue
        parts += 1; stack = [v]
        while stack:
            x = stack.pop()
            if x.index in seen: continue
            seen.add(x.index); stack.extend(e.other_vert(x) for e in x.link_edges)
    bm.free()
    print(f"[mesh] {o.name}: verts {len(o.data.vertices)} tris {len(o.data.loop_triangles)} parts {parts} nonmanifold_edges {nonmanifold} uv {len(o.data.uv_layers)} textures {imgs}")
size = mx - mn
print(f"[dims] min {tuple(round(c,3) for c in mn)} max {tuple(round(c,3) for c in mx)} size {tuple(round(c,3) for c in size)} tris {tris}")

# Render 4 views side by side.
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 24
scene.render.resolution_x, scene.render.resolution_y = 1600, 420
scene.render.film_transparent = False
world = bpy.data.worlds.new("w"); scene.world = world; world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.85, 0.82, 0.92, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 1.0
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sun.data.energy = 3.5
sun.rotation_euler = (math.radians(50), 0, math.radians(-35)); scene.collection.objects.link(sun)
centre = (mn + mx) / 2
R = max(size) * 0.62
# Lay out 4 copies via 4 cameras rendered into one image using border regions.
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); scene.collection.objects.link(cam); scene.camera = cam
cam.data.type = "ORTHO"; cam.data.ortho_scale = max(size) * 1.15
views = [("front", (0, -1, 0)), ("side", (1, 0, 0)), ("three_q", (0.8, -0.8, 0.35)), ("back", (0, 1, 0.2))]
import os
tiles = []
scene.render.resolution_x = scene.render.resolution_y = 420
for name, d in views:
    dv = Vector(d).normalized()
    cam.location = centre + dv * R * 4
    cam.rotation_euler = (-dv).to_track_quat("-Z", "Y").to_euler()
    path = out.replace(".png", f"_{name}.png"); scene.render.filepath = path
    bpy.ops.render.render(write_still=True); tiles.append(path)
print("[render]", tiles)
