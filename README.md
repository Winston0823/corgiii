# Corgi Skate

Browser skateboarding sandbox starring a corgi. TypeScript · Vite · three.js · Rapier · React.
Current build: **P6**: the **Blossom Gardens** skatepark (pool, bowls, mini ramp, street plaza, terrace and snake run) with the optional **Sky Garden** platform course (timer, checkpoints, medals, best time), the Blender/Tripo corgi on a modelled board, plus the physics lab (Esc → Settings → Level) with ollies, flips, spins, grinds, manuals, bails, remappable controls, chase/orbit camera, and the painterly look (open **Look lab** on the title screen for the standard-vs-painterly A/B).

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit + physics scenarios (headless)
npm run e2e        # Playwright smoke (builds required: npm run build first)
npm run build
```

Controls (remappable in Esc → Settings → Keys): **W** push · **A/D** carve · **S** brake · **Space** hold/release ollie · **Shift** crouch, release on a ramp to pump · **Q/E** spin · **F+A/D** kick/heelflip · **F+W/S** shove-it · **G** grind (automatic in Flow) · **C+W/S** nose/tail manual · **V** recenter camera · mouse drag to look · **R** reset · **1** next spot · **`** debug · **Esc** pause.
Gamepad: left stick steer, A ollie, X push, B brake, Y grind, LB/RB spin, LT pump, RT flip, D-pad ↓ manual, right stick camera (or flick tricks in settings).

Course: Esc → **Sky Garden course** (or ride to it on the east side). Follow the pink paw prints to pop; falling or **R** returns to the last checkpoint. Esc → **Next spot** cycles spawn points.

Debug: rec / replay buttons (bottom right) record your inputs and replay them deterministically.

Docs: `DECISIONS.md`, `ASSET_MANIFEST.md`, `TEST_REPORT.md`. Tuning lives in `src/config/`.
Park and lab geometry: `assets-source/blender/build_park.py`, `build_lab.py` (see ASSET_MANIFEST.md to regenerate).
