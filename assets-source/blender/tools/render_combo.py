"""Render corgi.glb standing on board.glb (rest pose) from a few angles (Cycles CPU)."""
import math, os, sys
import bpy
from mathutils import Vector
root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
out = sys.argv[-1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(root, "public/assets/characters/board.glb"))
bpy.ops.import_scene.gltf(filepath=os.path.join(root, "public/assets/characters/corgi.glb"))
for o in bpy.context.scene.objects:
    if o.type == "ARMATURE" and o.animation_data:
        o.animation_data.action = bpy.data.actions.get("idle")
bpy.context.scene.frame_set(1)
sc = bpy.context.scene
sc.render.engine = "CYCLES"; sc.cycles.samples = 24; sc.render.resolution_x = sc.render.resolution_y = 480
w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.86, 0.84, 0.93, 1)
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sun.data.energy = 3.2
sun.rotation_euler = (math.radians(40), 0, math.radians(-35)); sc.collection.objects.link(sun)
bpy.ops.mesh.primitive_plane_add(size=6, location=(0, 0, -0.11))
cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); sc.collection.objects.link(cam); sc.camera = cam
cam.data.lens = 60
for name, d, tgt in (("q34", (1.0, -1.1, 0.55), (0, 0, 0.25)), ("side", (1.6, 0, 0.25), (0, 0, 0.25)), ("under", (0.6, -0.3, -1.6), (0, 0, 0))):
    d = Vector(d)
    cam.location = Vector(tgt) + d * 1.25
    cam.rotation_euler = (Vector(tgt) - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.render.filepath = out.replace(".png", f"_{name}.png")
    bpy.ops.render.render(write_still=True)
