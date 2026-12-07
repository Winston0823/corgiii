import math, os, sys
import bpy
from mathutils import Vector
bpy.ops.wm.open_mainfile(filepath=os.path.join(os.path.dirname(__file__), "..", "corgi.blend"))
sc = bpy.context.scene; arm = bpy.data.objects["corgi_rig"]
arm.animation_data_create(); arm.animation_data.action = bpy.data.actions["idle"]; sc.frame_set(1)
sc.render.engine = "CYCLES"; sc.cycles.samples = 24; sc.render.resolution_x = sc.render.resolution_y = 420
w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.86, 0.84, 0.93, 1)
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sun.data.energy = 3.0
sun.rotation_euler = (math.radians(50), 0, math.radians(-30)); sc.collection.objects.link(sun)
cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); sc.collection.objects.link(cam); sc.camera = cam
cam.data.lens = 85
tgt = Vector((0, -0.25, 0.48))
for name, d in (("front", (0.25, -1, 0.1)), ("side", (1, -0.25, 0.05))):
    cam.location = tgt + Vector(d).normalized() * 1.1
    cam.rotation_euler = (tgt - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.render.filepath = sys.argv[-1].replace(".png", f"_{name}.png"); bpy.ops.render.render(write_still=True)
