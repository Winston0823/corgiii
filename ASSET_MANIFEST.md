# Asset manifest

| Asset | Path | Source | Generator / command | Status | Notes |
|---|---|---|---|---|---|
| Physics lab (Blender source) | `assets-source/blender/lab.blend` | Original | `.venv-blender/bin/python assets-source/blender/build_lab.py` | Graybox | Blender 5.3 (bpy module). VIS_/COL_/SPAWN_ naming. |
| Physics lab render mesh | `public/assets/levels/lab.glb` (98 KB) | Original | same script | Graybox | VIS_ meshes + SPAWN_ empties, extras: `surface`, `obstacle`. No materials (runtime graybox). |
| Physics lab collision | `public/assets/levels/lab.collision.json` (390 KB) | Original | same script | Graybox | 13 static trimeshes, 4,158 tris, per-triangle corner normals (smooth by 30°), 8 spawns. |
| Lab rails & ledge | `RAIL_*` guides in `lab.collision.json` (`rails`), tubes/posts as COL_/VIS_ | Original | `build_lab.py` | Graybox | Straight round rail (6 m, top 0.40 m), 5 m-radius quarter-circle rail (top 0.35 m), 6 m ledge edge (0.40 m). |
| Painterly benchmark (Blender source) | `assets-source/blender/bench.blend` | Original | `.venv-blender/bin/python assets-source/blender/build_bench.py` | Benchmark | Ground, quarter-pipe ramp, bevelled stone arch with **cavity baked to vertex colours**, 3 noise rocks, material sphere, foliage-card bush with spherical custom normals. |
| Painterly benchmark | `public/assets/bench/bench.glb` (175 KB, 5,572 tris) | Original | same | Benchmark | Materials assigned at runtime from the `material` extra. |
| Brush texture | `public/assets/textures/brush.png` (512², tileable, linear data) | Original, procedural | `python3 assets-source/textures/gen_textures.py` | Placeholder art | R small strokes, G large value patches, B directional strokes. To be replaced by hand-painted maps. |
| Foliage card | `public/assets/textures/leaf.png` (256², sRGB, alpha) | Original, procedural | same | Placeholder art | Painted leaf cluster with pink blossoms. |
| Corgi (Tripo source) | `assets-source/tripo/a.glb` (+ `a.task.json`, prompts) | **Generated with Tripo** (text-to-3D, task ae394fa0) from an original prompt written after the hero concept and corgi photos | Tripo API v3.0 | Source | 29.4 k tris, 4 k albedo. Check Tripo's terms for commercial use before release. |
| Corgi (game) | `public/assets/characters/corgi.glb` (1.95 MB) + `corgi.manifest.json`; `assets-source/blender/corgi.blend` | Tripo mesh + original Blender rig, open mouth, tongue, accessories, clips | `.venv-blender/bin/python assets-source/blender/build_corgi.py` | **Hero v1** | 28 bones, 17 clips + blink/pant, 2 k JPEG albedo; goggles, lavender scarf, satchel, open grin + tongue (out by default). |
| Skateboard | `public/assets/characters/board.glb` (225 KB); `assets-source/blender/board.blend` | Original | `.venv-blender/bin/python assets-source/blender/build_board.py` | **Hero v1** | 0.80 × 0.23 m deck with kicktails/concave, trucks, wheels, paw sockets matching the corgi. |
| Deck texture | `public/assets/textures/board_deck.png` | Original, procedural | `python3 assets-source/textures/gen_board.py` | v1 | Grip top (charcoal + small paw), pink bottom with cream paw decal and yellow pinstripe. |
| Placeholder corgi | `src/game/player/BoardVisual.ts` | Original primitives | n/a | Fallback only | Used only if the character GLBs fail to load. |
| References | `references/` | User supplied | n/a | **Missing on disk** | See `references/README.md`. |

Lab contents (runtime coords, metres, Y-up, +Z forward): 80×80 m ground with bowl hole · 25 m flat run · 2 m-radius 90° quarter pipe (z=30) · 10° and 20° banks, 1.5 m tall with 1 m fillets · half pipe (two 2 m quarters, 4 m flat) · 70° spine · 0.15 m curb · 0.6 m platform with 2 stairs and a 10° access bank · sunken round bowl (r=2 m flat, 2.4 m radius transitions to 75°, 1.78 m deep).

Regenerate:
```bash
python3 -m venv .venv-blender && .venv-blender/bin/pip install bpy==5.3.0
.venv-blender/bin/python assets-source/blender/build_lab.py
```

## Park (P6)

| File | What | Source |
|---|---|---|
| `public/assets/levels/park.glb` | 17 render meshes, one per surface (~29k tris), glTF extras `surface` | `assets-source/blender/build_park.py` |
| `public/assets/levels/park.collision.json` | 109 colliders (~21k tris), 9 rails, 7 spawns, course `sky_garden` (5 checkpoints, par times, pop marks), skate lines | same |
| `assets-source/blender/park.blend` | editable scene | same |
| `public/assets/textures/banner.png`, `paw_decal.png` | pink swallowtail banner, paw decal (original) | `assets-source/textures/gen_park.py` |

Park contents (runtime coords): plaza spawn (0,0,−2) · pool at (0,22) 18×12 m rounded rectangle, 2.2 m deep, 2.4 m transitions to 80°, metal coping · mini bowl (−26,22) · mini ramp (26,22), two 1.8 m quarters with coping · street: funbox with raised ledge, flat bar, manual pad, long ledge, 4-stair with kinked handrails, kicker · terrace 4 m (x −58..−40) with push-up ramp and snake run · Sky Garden course at x = 52.5 · decor: aqueduct, gate arch, blossom trees, beds, benches, banners, cliffs, waterfalls, floating islands.

Regenerate:
```bash
python3 assets-source/textures/gen_park.py
.venv-blender/bin/python assets-source/blender/build_park.py
```
