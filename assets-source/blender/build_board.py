"""
Corgi Skate — skateboard (spec §7, P5), after the hero concept: pink deck with a cream paw
decal underneath, charcoal grip, silver trucks, yellow wheels. Dimensions come from the
physics config (src/config/physics.ts): 0.80 x 0.23 m deck, 0.48 m wheelbase, 0.16 m track,
0.035 m wheels, deck top 0.11 m above the ground.

Runtime nodes: VIS_deck, truck_F/truck_R (pivot at the baseplate, lean about forward axis),
wheel_FL/FR/RL/RR (origin at the axle, spin about local X), SOCKET_paw_* (deck-top paw
positions read from the corgi manifest), SOCKET_rider (deck-top centre).
Origin = deck top centre. Run: .venv-blender/bin/python assets-source/blender/build_board.py
"""
import json
import math
import os
import sys

import bpy  # noqa: E402
import bmesh  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_GLB = os.path.join(ROOT, "public", "assets", "characters", "board.glb")
OUT_BLEND = os.path.join(ROOT, "assets-source", "blender", "board.blend")
DECK_TEX = os.path.join(ROOT, "public", "assets", "textures", "board_deck.png")
MANIFEST = os.path.join(ROOT, "public", "assets", "characters", "corgi.manifest.json")
L, W, T = 0.80, 0.23, 0.012
WHEELBASE, TRACK, WHEEL_R, WHEEL_W, DECK_H = 0.48, 0.16, 0.035, 0.032, 0.11


def mat(name, rgba, rough=0.7, metal=0.0, image=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if image:
        tex = m.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(image)
        m.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return m


def deck():
    """Stadium outline, kicktails and concave; solidified; atlas UVs (top | bottom)."""
    bm = bmesh.new()
    nl, nw = 64, 14
    half_l, half_w, r = L / 2, W / 2, W / 2
    grid = []
    for i in range(nl + 1):
        y = -half_l + L * i / nl
        row = []
        end = abs(y) - (half_l - r)
        k = math.sqrt(max(0.0, 1 - (end / r) ** 2)) if end > 0 else 1.0
        k = max(k, 0.08)
        for j in range(nw + 1):
            x = (-half_w + W * j / nw) * k
            z = 0.003 * (x / half_w) ** 2  # concave
            tail = abs(y) - 0.25
            if tail > 0:
                z += 0.04 * (tail / 0.15) ** 1.6  # kicktails
            row.append(bm.verts.new((x, y, z)))
        grid.append(row)
    for i in range(nl):
        for j in range(nw):
            bm.faces.new((grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j]))
    me = bpy.data.meshes.new("deck")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("VIS_deck", me)
    bpy.context.scene.collection.objects.link(ob)
    sol = ob.modifiers.new("solid", "SOLIDIFY")
    sol.thickness, sol.offset = T, -1.0
    bev = ob.modifiers.new("bev", "BEVEL")
    bev.width, bev.segments, bev.limit_method = 0.003, 2, "ANGLE"
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.modifier_apply(modifier="solid")
    bpy.ops.object.modifier_apply(modifier="bev")
    # Atlas UVs: top faces -> left half, everything else -> right (pink, paw decal).
    me = ob.data
    uv = me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        top = poly.normal.z > 0.5
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index].co
            u = (v.x / W + 0.5) * 0.5
            vv = (v.y / L) + 0.5  # nose (-Y blender = +Z runtime) at v=0
            uv.data[li].uv = (u if top else 0.5 + (0.5 - u), 1 - vv)
    for p in me.polygons:
        p.use_smooth = True
    return ob


def truck(name, y):
    """Baseplate + hanger + axle; origin at the baseplate (lean pivot)."""
    bm = bmesh.new()
    def box(cx, cy, cz, sx, sy, sz):
        r = bmesh.ops.create_cube(bm, size=1.0)
        for v in r["verts"]:
            v.co.x = v.co.x * sx + cx
            v.co.y = v.co.y * sy + cy
            v.co.z = v.co.z * sz + cz
    box(0, 0, -0.004, 0.055, 0.075, 0.008)  # baseplate
    box(0, 0, -0.022, 0.03, 0.03, 0.03)  # kingpin block / bushings
    axle_z = -(DECK_H - WHEEL_R) + T  # relative to the deck bottom
    box(0, 0, axle_z + 0.008, 0.13, 0.026, 0.022)  # hanger
    bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=0.004, radius2=0.004, depth=TRACK + WHEEL_W,
                          matrix=__import__("mathutils").Matrix.Translation((0, 0, axle_z)) @ __import__("mathutils").Matrix.Rotation(math.radians(90), 4, "Y"))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = (0, y, -T)
    return ob, axle_z


def wheel(name, parent, x, axle_z, m_wheel, m_bear):
    bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=WHEEL_R, depth=WHEEL_W, rotation=(0, math.radians(90), 0))
    ob = bpy.context.object
    ob.name = name
    bev = ob.modifiers.new("bev", "BEVEL")
    bev.width, bev.segments = 0.007, 3
    bpy.ops.object.modifier_apply(modifier="bev")
    bpy.ops.object.transform_apply(rotation=True)
    for p in ob.data.polygons:
        p.use_smooth = True
    ob.data.materials.append(m_wheel)
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=WHEEL_R * 0.45, depth=WHEEL_W + 0.002, rotation=(0, math.radians(90), 0))
    core = bpy.context.object
    core.name = name + "_bearing"
    core.data.materials.append(m_bear)
    core.parent = ob
    ob.parent = parent
    ob.location = (x, 0, axle_z)
    return ob


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    m_deck = mat("deck", (1, 1, 1, 1), 0.65, image=DECK_TEX)
    m_metal = mat("metal", (0.75, 0.77, 0.82, 1), 0.35, 0.8)
    m_wheel = mat("wheel", (0.97, 0.83, 0.36, 1), 0.55)
    m_bear = mat("bearing", (0.25, 0.25, 0.3, 1), 0.4, 0.6)
    d = deck()
    d.data.materials.append(m_deck)
    for name, y in (("truck_F", -WHEELBASE / 2), ("truck_R", WHEELBASE / 2)):
        t, axle_z = truck(name, y)
        t.data.materials.append(m_metal)
        t.parent = d
        side = "F" if name.endswith("F") else "R"
        wheel(f"wheel_{side}L", t, TRACK / 2, axle_z, m_wheel, m_bear)
        wheel(f"wheel_{side}R", t, -TRACK / 2, axle_z, m_wheel, m_bear)
    # Paw sockets from the corgi manifest (runtime x, y, z) -> Blender (x, -z, y); on deck top.
    paws = json.load(open(MANIFEST))["paw_contacts"] if os.path.exists(MANIFEST) else {}
    for key, (x, _y, z) in paws.items():
        e = bpy.data.objects.new(f"SOCKET_paw_{key}", None)
        e.location = (x, -z, 0.0)
        e.parent = d
        bpy.context.scene.collection.objects.link(e)
    rider = bpy.data.objects.new("SOCKET_rider", None)
    rider.parent = d
    bpy.context.scene.collection.objects.link(rider)
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    for o in bpy.context.view_layer.objects:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format="GLB", use_selection=True, export_yup=True, export_apply=True,
                              export_materials="EXPORT", export_image_format="JPEG", export_jpeg_quality=90, export_extras=True)
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    print("[build_board] wrote", OUT_GLB)


if __name__ == "__main__":
    main()
    sys.exit(0)
