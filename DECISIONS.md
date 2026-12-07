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

## P2 — Air, grinds, manual, landing (2026-12-06)

| # | Decision | Why |
|---|---|---|
| D19 | Ollie = impulse along support normal blended 25 % with world up; outward-only on steep walls; one pop per support period; 70 ms coyote, 100 ms buffer; 120 ms pop lockout before contact can re-ground | Spec §5.5. Measured: tap 0.55 m rise, full charge 0.88 m; forward speed kept within 2 %. |
| D20 | Rider spin rotates the rider/board frame about world up; flips (roll) and shove-its (deck yaw) are a **deck offset** relative to the rider; all angles accumulate incrementally and signed | Board rotates independently of the rider; no Euler wrap; partial rotations measurable. |
| D21 | **Bounded spin settle assist**: on releasing Q/E, if within 70° of the next 180 the spin eases onto it (Flow full, Precision half); decided once at release | Without it, any spin over-rotated (spin rate persists) and 180s were unlandable; first version settled everything, so sideways landings never bailed. Spec allows bounded landing assist. |
| D22 | Landing judgement is a pure function (`Landing.ts`): tilt, heading vs travel (abs, so fakie is fine), flip/shove residual, impact speed, leftover spin; worst criterion wins | Unit-testable thresholds; Flow scales tilt tolerance ×1.25, Precision ×0.85. |
| D23 | Tricks bank (`TrickDetected`) only on a non-bail landing; bails drop the pending line | "No score for tricks not landed" (spec §5.6). |
| D24 | Bail: controls off, tumble visual, heavy scrub; after 0.7 s recover in place if that spot is flat and slow, else last safe pose (stable, flat, 4 contacts, ≥0.3 s) | Spec §5.6. |
| D25 | Grind = body switched to **kinematic**, moved by arc length `s` with signed speed, gravity along tangent, μ·g friction (50-50 0.06, boardslide 0.18); dynamic body restored with tangent velocity on exit | One physics authority per state (spec §5.7). Measured 50-50 decel 0.667 m/s² = μg 0.589 + drag 0.08. |
| D26 | Rail capture: truck contact point within 0.12 m (×1.6 Flow), from above only, not rising, speed ≥0.6 m/s, heading within 25° (50-50) or crosswise (boardslide), line of sight from COM (rails excluded), 0.4 s per-rail recapture cooldown; Flow auto-grinds, Precision needs G | Never snaps across walls/floors (tested with a hidden rail under the platform). |
| D27 | Swept ball cast along the rail each tick; a hit ends the grind as a bail | Obstruction (spec §5.7). |
| D28 | Rail tubes/posts block the body but are never wheel support (probes + suspension projection exclude them) | Otherwise the board "rode" rails as ground. |
| D29 | Manual: unstable balance θ̈ = k·θ + control·input + terrain − assist·(damping); physical support stays 4-probe, deck pitch 11° is a visual offset | "No suspension explosion" (load stayed 1.000 ± 0.0004 g); spec allows pitch about a truck; physical single-truck support deferred. |

## P3 — Controls and camera

| # | Decision | Why |
|---|---|---|
| D30 | `InputState` tracks holders per source (keyboard, each pad button, stick, gestures) | One device releasing must not release another's hold. |
| D31 | Gamepad: buttons may drive several actions; left stick is analog steer **and** digital left/right (hysteresis 0.6/0.4); up/down become push/brake only while Flip (RT) or Manual (D-pad ↓) is held | No core trick requires analog input (spec §6). |
| D32 | Right stick: camera (default) or flick gestures (setting). Gesture = pull down crouch (pump), flick up within 220 ms = ollie (charged by the crouch), through a side = kick/heelflip at the pop; slow return = stand up | Timestamped, so poll rate does not matter (tested at 16 ms and 4 ms sampling). |
| D33 | Settings v2 in localStorage with migration from v1, validation, storage-failure fallback; rebinding moves a key from its old action; Esc/pause always reachable | Spec §11. |
| D34 | Camera heading is an angle, rate-limited (2.4 rad/s skate profile), follows travel only on flat ground (normal.y > 0.8) or fast horizontal air, holds on ramps/walls | No sudden 180 when riding fakie; QP stays framed. |
| D35 | Final unsmoothed sphere cast from rider to the smoothed camera position clamps it to free space; when squeezed close, aim moves from look-target toward the rider | Half-pipe fixture exposed smoothing lag pushing the camera into the opposite wall and the rider out of frame. |
| D36 | Mouse orbit = drag on canvas (pointer capture), 1.6 s grace then eases back while moving; free view while idle; recenter key V / L3 | Spec §6. No pointer lock (fits the website and the artifact frame). |

## P4 — Painterly rendering

| # | Decision | Why |
|---|---|---|
| D37 | Painterly = `MeshToonMaterial` + `onBeforeCompile` + `customProgramCacheKey` | Keeps native shadows, skinning, instancing, fog, colour management (spec §9 preference). Verified: skinned mesh, instanced foliage, shadows and fog render in the benchmark with zero shader errors. |
| D38 | Direct light = soft wrap ramp through an artist palette (lavender shadow → pink mid → warm lit); shadow-map visibility slides along the ramp instead of multiplying to black | "Combine shadow visibility with indirect lighting without double-darkening." |
| D39 | Brushwork in **world space (tri-planar)** for static scenery, **UV space** for moving/skinned meshes; never screen space | No swimming under camera motion. |
| D40 | Brush texture is a *data* texture (NoColorSpace, linear); leaf card is *colour* (sRGB); tone mapping once at output with **Neutral** (Khronos PBR Neutral) | ACES desaturated the pastel palette. |
| D41 | Benchmark A/B renders the **same full view twice**, side by side | The first split cut one view in half, so the halves showed different objects. |
| D42 | Lab defaults to the painterly look; "Graybox lab" stays in settings | Physics testing keeps the metre grid. |
| D43 | `patch` renamed `valuePatch` in GLSL | `patch` is reserved in GLSL ES 3.0 (caught by the browser test). |

## Open (P2–P4)
- Pump strength, grip and spin rates still need your playtest (see P1 notes).
- Manual uses visual pitch over 4-probe support; true single-truck support is a later refinement.
- No reverts, no powerslide input, no coping stalls yet.
- Painterly lab reads warm/peach and low-contrast against the hero image; the real park art (P6) needs whiter concrete, greener foliage, stronger value structure. Concept art pending (Chrome not connected).

## P5 — Corgi, board and animation

| # | Decision | Why |
|---|---|---|
| D44 | Corgi body from **Tripo text-to-3D** (3 variants: v3.0 ×2, v2.5 ×1); variant **a** chosen | Only true quadruped stance with long corgi body, separated legs, big ears, blaze, ruff, fluffy tail. v2.5 stood bipedal; b sat like a bean. Prompts and task JSON in `assets-source/tripo/`. |
| D45 | Everything after generation is **Blender (bpy 5.3) scripts**: normalise, landmarks, mouth, rig, skin, accessories, clips, export | Reproducible; no hand edits; `build_corgi.py` regenerates `corgi.glb` + `corgi.blend`. |
| D46 | Normalise: head → runtime +Z, paw spacing **0.36 m** (board sockets ±0.18), paws on y=0; scale ×0.785 | Board stance from physics; final height 0.71 m to the ear tips (hero: dog fills the board). |
| D47 | Landmarks found from geometry + texture (dark texels on the head = eyes/nose) | Fully automatic placement for rig and accessories; first version had orientation inverted and paw pads as the "nose": fixed and verified by renders. |
| D48 | **Open mouth (user request, hero reference)**: bisect the muzzle on the mouth line, split edges within ±5 cm, rotate the lower jaw 40° about a hinge 8.5 cm behind the nose with falloff so corners stay closed ('D' grin); dark cavity behind; modelled, grooved tongue resting on the jaw and hanging over the lip, slightly to the corgi's left; tongue out by default | First tongue was a separate blob under a closed mouth and looked stuck on. |
| D49 | Skin weights: automatic (bone heat) on a **watertight voxel proxy of the closed-mouth copy**, transferred by nearest-face interpolation; 4 influences, normalised | Tripo mesh has 126 loose fur tufts and ~5 k non-manifold edges; opening the mouth made the proxy leak (heat weighting failed, 0 weights) until the proxy came from the closed copy. Result: 0 unweighted vertices. |
| D50 | Rig: 28 deform bones (spine 3, neck, head, jaw, tongue, ears, eyelids, 4×3 legs, tail 2, scarf 3) + authoring-only IK targets/poles (not exported) | Leg IK keeps paws planted on the deck while authoring; clips are **baked to FK** and constraints muted before export (glTF sampling would otherwise re-solve IK to rest). |
| D51 | IK pole angles found by search (min rest twist) | Guessed −90° twisted the hind legs 173° (showed as stray "sticks"); tuned: < 1° at rest. |
| D52 | Accessories fitted to the fur by **inward ray casts in the band plane + median filter** (scarf, goggle strap) and raycast placement (lenses, satchel) | Shrinkwrap snapped rings to ears/tufts (zigzag). Satchel strap removed: read as sticks next to the board. |
| D53 | Eyelids/tongue/scarf bones excluded from body weighting; eyelids procedural at runtime | A blink would otherwise collapse the face. |
| D54 | Runtime: in-place clips blended by state weights (idle fills the remainder), one-shots (push/land/celebrate) with a sine envelope, procedural blink/wink/pant and damped-spring ears/tail/scarf; deck flips independently; manuals pivot about the grounded truck; wheel spin = distance / radius | Spec §7: no root motion drives physics; physics owns the trajectory. |
| D55 | No runtime two-bone IK yet | Clips are authored on the deck height; paws stay on the deck except in flips/tumbles (intended). Revisit if paws slide on ramps. |
| D56 | No LOD1/LOD2 yet | LOD0 29.4 k tris meets budget; Decimate-based LODs are a P8 task. |

## P5 polish — animation/rig bugs found in game (user report: "tongue flies out of the mouth")

| # | Root cause | Fix | Guard |
|---|---|---|---|
| D57 | Mesh objects `tongue`, `eyelid_L/R` had the **same names as their bones**; GLTFLoader renamed the bones (`tongue_1`), so three.js bound the bone tracks to the meshes | All accessory objects prefixed `acc_` (asserted in the build) | Unit: node names unique, every channel targets a joint |
| D58 | Tongue mesh origin was at the world origin (~0.5 m from the mouth): any tongue-bone **scale** swung it around the feet | Tongue origin and tongue-bone head set to the tongue root inside the mouth; all bone-attached meshes get centred origins | Unit: meshes on scaled bones pivot within 6 cm |
| D59 | three.js `PropertyMixer` only writes a bone when its animated value **changes**; constant tracks (jaw, tongue, held poses) were not reset each frame, so procedural pant/spring rotations **accumulated** (18 cm tongue drift) | Avatar restores procedural bones to their last animated pose before `mixer.update`, caches the result, then layers procedural motion | Browser: tongue drift in head space < 3.5 cm in every state over 3 s (measured 3–5 mm) |
| D60 | Springs assumed bone-local axes, which differ after glTF export | Springs and pant rotate about **rider-space** axes converted per bone (`rotRider`) | Browser: scarf always behind the head and on the back, ears above the head |
| D61 | Legs were fully straight at rest (singular IK, no reach): knee pops of 37–82° in wobble/push | Natural leg bend at rest; push is FK for the pushing leg (big stroke behind the hip); wobble/recovery/tumble lengthened, amplitudes reduced | Unit: max per-frame rotation < 25° (worst now 19.5°), loop seams < 1e-3 (measured ~1e-7) |
| D62 | Scarf bones were at guessed positions, not along the fitted ribbon, and the ribbon draped down the flank | Ribbon routed along the top of the back; scarf bones snapped onto the ribbon | Browser invariant above |
| D63 | Push clip (0.6 s) was longer than the 0.45 s push cadence | Retimed to 14 frames (0.47 s) | — |
| D64 | Character viewer `#viewer` ("Meet the corgi" on the title screen) | Every avatar state in the in-game shader with deterministic stepping, for review and browser tests | Contact sheets in `docs/screenshots/p5-viewer-*` |

## P6 — skatepark and platforming course

| # | Decision | Why |
|---|---|---|
| D65 | **Blossom Gardens** park is the default level (`Settings.level`, park/lab, "on next load"). Built entirely by `assets-source/blender/build_park.py`, reusing the lab's `Builder`, profiles, rails, spawns and export | One source of truth for geometry; the lab stays as the physics fixture |
| D66 | Render meshes are **joined per surface** at export (17 `VIS_` meshes); collision stays per obstacle in the sidecar | Draw-call budget (spec §12): measured 76 calls including the shadow pass in the busiest view |
| D67 | **Drop-in** (spec §5.4 "deliberate, not a teleport"): when a slow rider (≤ 4.5 m/s) rolls off near-flat deck and a steep (≥ 50°) *transition* surface (`surfaceProfiles[].transition`) continues below the lip, the board pivots about the coping along a short kinematic arc (energy conserved, support normal rotates with it), then hands back to the dynamic motor with a 0.3 s "wheels on the wall" grace. Popping airs out; box edges still drop | Without it an 80° pool wall launches you into a 2 m fall to the flat. Surface-flagged so terraces and ledges stay real drops |
| D68 | `Builder.mesh` flips **open** surfaces whose area-weighted normal points down after `recalc_face_normals` | recalc only guarantees consistency; it wound the pool, funbox and the lab's `platform_bank` inside-out, so smooth normals disagreed with Rapier and the motor fell back to faceted normals. Guarded by a test that every sky-visible collision face points up |
| D69 | **Sky Garden** is a straight south-running line (bank, 2 m gap, rail bridge, kicker gap, drop) with pop marks exported in metadata | A 90° corner after the first gap was unrideable at landing speed (grip-limited radius > 3 m). Marks drive the test bot and the paw hint decals |
| D70 | `CourseTracker` (sim-tick logic): timer starts at the first checkpoint; checkpoints in order; falling below the course deck or pressing R returns to the last checkpoint with the clock running; medals against par (gold 16 s / silver 21 / bronze 30); best time in `localStorage` (memory fallback) | Deterministic under replay; no rendering in the rule logic |
| D71 | Course runs switch the camera to the **platforming** profile (spec §6) and back after, without clearing held input | Wider framing for gaps; held W must survive the switch |
| D72 | Course readability: own `courseTop`/`courseEdge` surfaces (mint deck, lavender trim band), floating-island rocks, checkpoint flags, pink paw hints | Same-colour platforms read as flat ground from rider height ("invisible platforms") |
