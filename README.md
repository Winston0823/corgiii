# Corgi Skate

Browser skateboarding sandbox starring a corgi. TypeScript · Vite · three.js · Rapier · React.
Current build: **P5**: the Blender/Tripo corgi on a modelled board, animated from the physics state, plus physics lab with ollies, flips, spins, grinds, manuals, bails, remappable controls, chase/orbit camera, and the painterly look (open **Look lab** on the title screen for the standard-vs-painterly A/B).

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit + physics scenarios (headless)
npm run e2e        # Playwright smoke (builds required: npm run build first)
npm run build
```

Controls (remappable in Esc → Settings → Keys): **W** push · **A/D** carve · **S** brake · **Space** hold/release ollie · **Shift** crouch, release on a ramp to pump · **Q/E** spin · **F+A/D** kick/heelflip · **F+W/S** shove-it · **G** grind (automatic in Flow) · **C+W/S** nose/tail manual · **V** recenter camera · mouse drag to look · **R** reset · **1** next spot · **`** debug · **Esc** pause.
Gamepad: left stick steer, A ollie, X push, B brake, Y grind, LB/RB spin, LT pump, RT flip, D-pad ↓ manual, right stick camera (or flick tricks in settings).

Debug: rec / replay buttons (bottom right) record your inputs and replay them deterministically.

Docs: `DECISIONS.md`, `ASSET_MANIFEST.md`, `TEST_REPORT.md`. Tuning lives in `src/config/`.
Lab geometry: `assets-source/blender/build_lab.py` (see ASSET_MANIFEST.md to regenerate).
