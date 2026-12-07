"""Render key frames of corgi clips from corgi.blend (Cycles CPU) into one contact sheet.
Usage: python render_poses.py out_dir clip:frame ..."""
import math, os, sys
import bpy
from mathutils import Vector

out_dir = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else sys.argv[1]
specs = [a for a in sys.argv[2:] if ":" in a]
bpy.ops.wm.open_mainfile(filepath=os.path.join(os.path.dirname(__file__), "..", "corgi.blend"))
scene = bpy.context.scene
arm = bpy.data.objects["corgi_rig"]
scene.render.engine = "CYCLES"; scene.cycles.device = "CPU"; scene.cycles.samples = 16
scene.render.resolution_x = scene.render.resolution_y = 360
w = bpy.data.worlds.new("w"); scene.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.86, 0.84, 0.93, 1)
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sun.data.energy = 3.0
sun.rotation_euler = (math.radians(45), 0, math.radians(-40)); scene.collection.objects.link(sun)
# deck plane under the paws for reference
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, -0.006)); deck = bpy.context.object
deck.scale = (0.23, 0.8, 0.012)
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); scene.collection.objects.link(cam); scene.camera = cam
cam.data.type = "ORTHO"; cam.data.ortho_scale = 1.05
views = {"side": Vector((1, 0, 0.12)), "q34": Vector((0.75, -0.75, 0.35))}
arm.animation_data_create()
paths = []
for spec in specs:
    clip, frame = spec.split(":")
    arm.animation_data.action = bpy.data.actions[clip]
    scene.frame_set(int(frame))
    for vn, d in views.items():
        d = d.normalized()
        cam.location = Vector((0, 0, 0.32)) + d * 3
        cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        p = os.path.join(out_dir, f"pose_{clip}_{frame}_{vn}.png"); scene.render.filepath = p
        bpy.ops.render.render(write_still=True); paths.append(p)
print("[poses]", paths)
