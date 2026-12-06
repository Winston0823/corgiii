# Decisions log

Running record of engineering decisions (spec §0). Newest milestone last.

## P0 — Foundation (2026-12-06)

| # | Decision | Why |
|---|---|---|
| D1 | Pinned: three 0.187.0, @dimforge/rapier3d-compat 0.21.0, react 19.3.1, vite 8.4.1, vitest 5.1.2, typescript **5.9.3** (not 7.0), @playwright/test **1.63.0** | TS 7 is the new native compiler; 5.9 is the conservative choice for now. Playwright pinned to match the preinstalled Chromium build. |
| D2 | `rapier3d-compat` (WASM embedded as base64) | Works identically in Node tests and browsers with no WASM MIME/path setup. Cost: ~1.8 MB gzip game chunk. Revisit in P8 (`rapier3d` + streamed `.wasm`). |
| D3 | Simulation (`src/game/core/Simulation.ts`) has no renderer dependency; uses three.js math classes only | Same code runs headless in Vitest and in the browser; renderer consumes snapshots (spec §4). |
| D4 | 60 Hz fixed step, max 4 steps/frame, 0.25 s frame-delta cap, pause on hidden tab, resume without catch-up | Spec §4. `FixedClock`. |
| D5 | Input = `ActionFrame` bitmasks per tick, edges latched until consumed | Taps shorter than a tick are never lost; frames are plain data, so replays are exact. |
| D6 | Vite `assetsDir: 'build'` (hashed, immutable cache) vs `public/assets` (unhashed level files) | Avoids caching mutable level files as immutable on Vercel. |

## P1 — Board motor & physics lab (2026-12-06)

| # | Decision | Why |
|---|---|---|
| D7 | Dynamic Rapier body, **rotations locked**, **ball collider** (r = 0.21 m) centred on the COM | Orientation-independent collider; board orientation is explicit (quaternion) as spec §5.1 allows. Ball stays ~9 cm above the surface while suspended, so collider contact = walls/hard impacts only (no double support / pogo). CCD on. |
| D8 | Four truck probes cast along **board-down**; world-down probe only for airborne reacquire/landing assist | Spec §5.2. Hits whose normal is > 50° from board-up are walls, not support; normals > 35° apart are never averaged. |
| D9 | **Smooth normals from Blender corner normals**, triangle found by our own spatial hash | Rapier 0.21 returns `featureId = 0` for every trimesh ray hit (pinned by a unit test), so it cannot identify the triangle. Raw faceted normals made the board fight a 2.8°-stepped surface. Smooth error vs analytic circle: 0.53° (raw: 1.24°). |
| D10 | **Suspension = one spring/damper along the distance-field gradient** (Rapier `projectPoint` closest point → COM), falling back to the probe normal near walls/edges | First version used per-probe springs along an averaged normal; with kinematically driven orientation that is non-conservative and *gained* 8 J per 12 s in the half pipe and bounced on transitions. A force along ∇d derives from a potential, so only the damper removes energy. Now: −7.7 J (loss), single clean landing. |
| D11 | Damping uses **displacement velocity** (Δposition/dt) | Rapier's post-step `linvel` carries a constant −0.061 m/s (= 3/8·g·dt, substepping artifact) at rest; damping on it shifted equilibrium. Telemetry/energy also report displacement velocity (`velKin`). |
| D12 | Rolling resistance scales with **load factor** (N / mg, clamped 0–3) | Physically, rolling loss ∝ normal load; no rolling loss on a wall at zero load. |
| D13 | Carve yaw rate limited to what grip can hold (μ·g·load·0.95 / v); excess shows as slip | Spec §5.3 a_lat = v²/R. At 5.8 m/s full carve ⇒ R ≈ 4.5 m; at 2 m/s ⇒ R ≈ 1.5 m. |
| D14 | Kickturn = steering below 0.7 m/s pivots at 2.4 rad/s | "Explicit input" at near-zero speed (spec §5.3). Revisit in P3 (maybe needs a modifier). |
| D15 | Pump per spec formula; curvature measured from change of smooth support normal per metre (+ = concave), 60 ms filter | Zero on flat / air, 0.35 s cooldown, crouch-time window. A scripted "good" bot gets 21–26 J per pump. |
| D16 | Physics lab authored in Blender via `bpy` 5.3 (Blender-as-a-module, pip) | No Blender binary in this container; `bpy` wheel works headless and has the glTF exporter. Collision goes to a sidecar JSON (COL_ meshes + corner normals); GLB carries VIS_ meshes + SPAWN_ empties. |
| D17 | Graybox world-space metre grid material via `onBeforeCompile` + cache key | Readable speed/scale; stable under camera motion. Not final art (P4). |
| D18 | Placeholder corgi from primitives | Physics validation only (spec §0 allows grayboxes for this). Real Blender corgi = P5. |

## Open (not decided; spec §15 defaults in effect)
- Grip default 0.8 feels "sim" (4.5 m radius at 21 km/h). Expect to raise toward 1.0 after playtest.
- Half pipe loses ~15–20 % height per pass without pumping (2 m transitions are small; rolling loss under 2 g load). A well-timed pump bot only *slows* the decay (−0.05 m/pass). Spec wants pumping to be able to maintain/gain; likely raise `maxPumpWork` (35 → ~45 J) or allow pumping on the descending transition too. Needs your playtest.
- Assist presets exist (`flow`/`precision`) but there is no settings UI yet.
