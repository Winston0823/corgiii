# Corgi Skate

Browser skateboarding sandbox starring a corgi. TypeScript · Vite · three.js · Rapier · React.
Current build: **P1 physics lab** (graybox board motor; no tricks yet).

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit + physics scenarios (headless)
npm run e2e        # Playwright smoke (builds required: npm run build first)
npm run build
```

Controls: **W** push · **A/D** carve · **S** brake · **Shift** hold to crouch, release on a transition to pump · **R** reset · **1** next lab spot · **`** debug overlay (probes, normals, energy). Gamepad: left stick, X push, B brake, triggers pump.

Debug: rec / replay buttons (bottom right) record your inputs and replay them deterministically.

Docs: `DECISIONS.md`, `ASSET_MANIFEST.md`, `TEST_REPORT.md`. Tuning lives in `src/config/`.
Lab geometry: `assets-source/blender/build_lab.py` (see ASSET_MANIFEST.md to regenerate).
