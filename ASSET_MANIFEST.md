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
| Corgi + board | `src/game/player/BoardVisual.ts` | Original, procedural primitives | n/a | **Placeholder** | Painterly fur/board materials now; replaced by Blender corgi in P5. |
| References | `references/` | User supplied | n/a | **Missing on disk** | See `references/README.md`. |

Lab contents (runtime coords, metres, Y-up, +Z forward): 80×80 m ground with bowl hole · 25 m flat run · 2 m-radius 90° quarter pipe (z=30) · 10° and 20° banks, 1.5 m tall with 1 m fillets · half pipe (two 2 m quarters, 4 m flat) · 70° spine · 0.15 m curb · 0.6 m platform with 2 stairs and a 10° access bank · sunken round bowl (r=2 m flat, 2.4 m radius transitions to 75°, 1.78 m deep).

Regenerate:
```bash
python3 -m venv .venv-blender && .venv-blender/bin/pip install bpy==5.3.0
.venv-blender/bin/python assets-source/blender/build_lab.py
```
