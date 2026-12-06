# Test report

**Build:** P0 + P1 · 2026-12-06 · Linux container, Node 22.23.5, Chromium (Playwright 1.63.0, SwiftShader software WebGL)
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
