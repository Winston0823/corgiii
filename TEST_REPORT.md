# Test report

**Build:** P0–P4 · 2026-12-06 (P0/P1 section below kept for history; P2–P4 results at the end)
**Original build:** P0 + P1 · 2026-12-06 · Linux container, Node 22.23.5, Chromium (Playwright 1.63.0, SwiftShader software WebGL)
**Not tested:** real GPU, real keyboard/gamepad by a human, performance (headless software rendering is not representative; spec §13).

## Commands and results

| Command | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm test` (Vitest, headless Rapier against the real Blender lab) | **8 files, 34/34 passed** |
| `npm run build` | pass; landing chunk 70 KB gzip, lazy game chunk 1.84 MB gzip (Rapier WASM inlined), dist 15 MB incl. source maps |
| `npm run e2e` (Playwright) | **2/2 passed**: landing → Play → lab loads; W for 2.5 s ⇒ 5.76 m/s, z = 7.7 m; zero console errors |

## Physics acceptance (spec §13), measured

| Scenario | Criterion | Measured | Result |
|---|---|---|---|
| Flat coast | declines, no reversal, stops w/o jitter | mean decel 0.221 m/s² (rolling 0.18 + drag); max per-tick speed increase 0.0000; final 0.0000 m/s; rest jitter 0.0000 m/s | pass |
| Push | cadence, never exceeds flat target | 15 pushes / 7 s, min gap 0.467 s (cfg 0.45); max 5.91 m/s (target 6) | pass |
| Carve | smooth, grip-limited | 2.0 m/s ⇒ R 1.47 m; 5.8 m/s ⇒ R 4.48 m; velocity–heading misalignment < 1e-4 | pass |
| Bank 10° / 20° | no double gravity, no seam bounce | uphill decel vs g·sinθ + rolling + drag: +0.01 % / 0.00 % error; 0 airborne ticks; rolls back | pass |
| Bowl / half pipe (no pump) | energy decreases only by known losses | peaks 0.945 → 0.770 → 0.619 → 0.495 m; rolling loss 83.6 J; unexplained −7.7 J (damper; never positive) | pass |
| Pump | bounded, timing-dependent; none on flat | bot pumps 26.2 / 23.5 / 24.0 / 21.4 J (cap 35); peaks 1.105 → 0.957 vs 0.945 → 0.495 coasting; flat spam 0.000 J | pass (see open issue) |
| Quarter pipe, low speed | supported ascent, stall, rollback | max COM 0.89 m, max load 2.06 g, 0 airborne ticks, returns fakie | pass |
| Quarter pipe lip, high speed | tangent launch, no snap | takeoff horizontal fraction 1.5 % (vertical lip), apex 3.52 m, 1 landing back in transition | pass |
| Spine | transfer | 8 m/s ⇒ over the apex, grounded at x = 27.9 | pass |
| Collision | no tunnelling at cap | 14 m/s into 0.6 m wall: max COM x 29.795 (wall 30.0, ball r 0.21) | pass |
| Out of bounds | reset pipeline | 1 reset event, back on ground | pass |
| State machine | transitions + events | Spawn>Grounded, Grounded>Crouched, Crouched>Grounded, …, Grounded>Airborne, Airborne>Grounded | pass |
| Frame-rate independence | < 2 % distance deviation | 30 fps 1.13 %, 120 fps 0.37 %, 144 fps 0.37 % (of 22.9 m path) | pass |
| Replay | deterministic | bit-identical position & orientation after 6 s replay | pass |
| Asset fixture | axis/scale/naming | every COL_ has VIS_ with matching bounds (1e-3 m); QP 2.000 m tall at z 30; SPAWN_ markers present | pass |
| Smooth normals | ≤ 1° | 0.53° worst on 2 m QP (raw faces 1.24°) | pass |

## Not yet covered (later milestones)
Ollie/air/landing/bail/grind/manual (P2), camera fixtures and orbit (P3), UI size checks, performance on real hardware (P8).

## Screenshots
`docs/screenshots/`: landing, lab with debug overlay, quarter pipe, half pipe, bowl, banks (software rendering).


---

# P2–P4 results (same machine, software WebGL)

| Command | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm test` | **12 files, 66/66 passed** (P0/P1 suite + tricks, camera fixtures, settings, gestures) |
| `npm run build` | pass; landing 75 KB gzip; game chunk 1.69 MB gzip (Rapier WASM inlined); benchmark chunk 2.6 KB + shared three.js 158 KB |
| `npm run e2e` | **6/6 passed**: smoke, lab views, trick views, pause/rebind (Esc stops the clock; rebinding ollie to J then J pops; setting persisted), menus at 1920×1080, look lab with zero shader errors |

## P2 physics (measured)

| Scenario | Measured | Result |
|---|---|---|
| Flat ollie | apex rise 0.633 m; forward speed 4.91 → 4.81 m/s at apex (2 %); exactly 1 pop despite spamming release in air; clean landing; "ollie" banked | pass |
| Crouch charge | tap 0.545 m, full charge 0.884 m | pass |
| Coyote | roll off 0.6 m platform, ollie 2 ticks after contact loss → `contactLoss`, `pop` | pass |
| Jump buffer | release 50 ms before touchdown → pops on landing | pass |
| Wall pop | on the QP wall, pop velocity (0, 5.24, −1.40): outward | pass |
| Air steering | lateral Δv 0.627 m/s vs bound 0.650 (accel × airtime); no reversal | pass |
| 180 | lands clean, rolling fakie, "180" banked | pass |
| Kickflip | deck roll 360.0°, rider tilt 0.0° (rotation independent of rider), "kickflip" banked | pass |
| Late flip | "board not caught 116°" → bail, nothing banked, Grounded again after recovery | pass |
| 90° landing / 4.5 m drop | bail (sideways 65°) / bail (impact 9.35 m/s); fakie roll-away ollie clean | pass |
| Rail at speed cap, no pop | min COM z −9.776 (rail at −10.0): no tunnelling | pass |
| 50-50 straight rail | 1 capture, exit "end" after 1.10 s, decel 0.667 m/s² (μg 0.589 + drag), "50-50" banked | pass |
| Curved rail | exits "end" along −z; COM offset error 0.0000 m after the capture blend | pass |
| Ledge | captured, exit "end" | pass |
| Hidden rail under floor / far rail | 0 captures | pass |
| Rail into wall | exit "obstruction" → bail, 1 capture only | pass |
| Manual (Precision, no correction) | 1.57 s then falls out (balance); load 1.0002–1.0004 g; 0 airborne ticks; "manual" banked | pass |
| Manual with correction bot | held the full 4 s | pass |
| Frame-rate independence (moved to open ground) | 30 fps 0.20 %, 120 fps 0.16 %, 144 fps 0.16 % | pass |

## P3 camera fixtures (headless, every frame)

| Fixture | Min clearance | LOS blocked | Max roll | Rider out of frame |
|---|---|---|---|---|
| QP 8.5 m/s air + rollback | 1.79 m | 0 | 6e-17 rad | 0 |
| Bowl carve laps | 0.98 m | 0 | 1e-16 | 0 |
| Half pipe (spawned on wall) | 0.20 m | 0 | 2e-16 | 0 (was 53 before fix) |
| Kickflip + 180 + fakie | 1.22 m | 0 | 8e-17 | 0; max yaw step 9e-16 rad/frame |
| Beside 0.6 m wall + forced orbit | 1.41 m | 0 | 4e-17 | 0 |
| Orbit | input 1.00 rad, held 1.00 during grace, 0.011 after return | | | |

## P4 painterly (software rendering: look only, not performance)
- Look lab: A/B split renders 42 draw calls, 16.9 k triangles, 15 programs; zero shader compile errors. Skinned mesh, instanced alpha foliage, shadows and fog all render with the painterly material.
- Frame time in this container is SwiftShader (CPU): 117–217 ms median. **Not representative**; real GPU numbers still need measuring (P8).
- Screenshots: `docs/screenshots/` (bench split, painterly lab views).

## Not tested
Real keyboard/gamepad by a human; real GPU performance; gamepad hardware (logic is unit-tested); WebGL context loss.


---

# P5 results

| Check | Result |
|---|---|
| `npm test` | **13 files, 71/71 passed** (adds character asset fixture: bones, clips, no authoring bones exported, metres/Y-up/standing on y=0, paw stance ±0.18 m, JPEG ≤ 2 k textures, ≤ 30 k tris, board sockets = corgi paws to 1 mm, deck 0.80 × 0.23 m) |
| `npm run e2e` | **6/6 passed** (smoke now waits on simulation ticks: software WebGL with the skinned corgi runs ~4–5 FPS and the clock correctly caps catch-up) |
| Blender build | 0 unweighted vertices of 17,377; IK rest twist < 1.01° on all legs; 17 clips + blink/pant baked |
| Visual checks (Cycles renders in `docs/screenshots/p5-*`) | stance on board, all clip key poses, open-mouth grin with tongue, wink/paw wave, tumble with eyes closed |

Not yet verified: on a real GPU (frame time with the skinned corgi), paw contact on steep ramps (no runtime IK), LODs.


## P5 polish (animation/rig) — after the "tongue flies out" report

| Check | Result |
|---|---|
| `npm test` | **14 files, 92/92 passed**, incl. the new animation quality gate (per clip: no NaN, max per-frame rotation < 25°, bone travel < 0.15 m, loop seams < 1e-3; unique node names; channels only on joints; meshes on scaled bones pivot within 6 cm) |
| Worst per-frame rotation | push 19.5°, celebrate 14.6°, tumble 12.2°, recovery 10.7°, wobble 10.6° (were 58°/22°/20°/29°/37°) |
| Loop seams | all loop clips ~1e-7 (max quaternion deviation) |
| `npm run e2e` | **8/8 passed**, incl. avatar invariants in all 17 states × 3 s: tongue drift 3–5 mm (was 180 mm), scarf 34–37 cm behind the head and ≥ 0.33 m above the deck, ears ≥ 0.10 m above the head bone, no NaN |
| Visual | `docs/screenshots/p5-viewer-states-1/2.png` (front, 3/4, side, face for every state), `p5-viewer-faces.png`, `p5-push-sequence.png` |

# P6 results — Blossom Gardens park and Sky Garden course

Commands: `npx vitest run` → **16 files, 109 tests passed** · `npx tsc --noEmit` clean · `npm run build` ok · `npx playwright test --trace off` → **9 passed** (lab specs now opt into the lab level; new `park.spec.ts`).

## Park physics (headless, real board motor, scripted inputs; `tests/physics/park.test.ts`)
| Scenario | Result |
|---|---|
| 7 spawns settle | all Grounded, speed < 0.02 m/s, at ride height |
| Push-up ramp plaza → 4 m terrace (bot) | finished in 10.1 s, no bails |
| Snake run terrace → plaza (bot, carving only) | 12.6 s, max 7.1 m/s, never airborne, worst support-normal step 1.5°/tick |
| Sky Garden (bot: 4 pops, grind) | 11.3 s line, tracker time 7.72 s from the start checkpoint → **gold**; all 5 checkpoints; 1.2 s on `rail_course_bridge`; never touched the ground |
| Course fall | steering off P0 respawns at `start`, clock keeps running; R mid-run goes to the checkpoint |
| Pool (2.2 m, 80°) drop-in + pumping | 1 drop-in, 0 airs, worst normal step 6.3°; peaks −0.37 → −1.20 m with 3 pumps vs −1.24 m coasting after 3 passes |
| Mini bowl | peaks 0.05 → −0.31 m pumped vs −0.59 m coasting |
| Mini ramp | peaks 1.67 → 1.33 m pumped vs 0.81 m coasting |
| Rails | flat bar, kinked handrail, long ledge, funbox ledge: 50-50 captured, no bails; pool coping grindable |
| Collision winding | 16 469 sky-visible faces checked, all point up |

Honest notes: the big pool loses height even with one pump per pass (rolling resistance over a 7 m flat ≈ one bounded pump); pumping both transitions is needed to hold it. The drop-in arc is a short kinematic pivot, by design (D67).

## Park rendering (software WebGL in the container: look only, not performance)
Busiest view (Sky Garden): **76 draw calls** including shadow pass, 141k triangles submitted (both passes), 16 programs, 9 textures. Real-GPU frame time still unmeasured (P8).
Screenshots: `docs/screenshots/p6-*.png`.
