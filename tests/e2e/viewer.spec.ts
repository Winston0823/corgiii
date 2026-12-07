import { expect, test } from '@playwright/test';

const STATES = ['idle', 'rolling', 'push', 'carve_L', 'carve_R', 'crouch', 'ollie_prep', 'air', 'kickflip', 'spin', 'land', 'grind', 'manual', 'wobble', 'bail', 'recovery', 'celebrate'];

test('avatar invariants hold in every state over time (tongue in mouth, scarf behind, no NaN)', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/#viewer');
  await page.waitForFunction(() => !!(window as any).__viewer, null, { timeout: 60_000 });
  const report = await page.evaluate((states) => {
    const v = (window as any).__viewer;
    v.stop();
    const root = v.avatar.root;
    const byName = (n: string) => { let r: any = null; root.traverse((o: any) => { if (o.name === n && (r === null || o.isBone)) r = o; }); return r; };
    const tongueMesh = (() => { let r: any = null; root.traverse((o: any) => { if (o.name === 'acc_tongue') r = o; }); return r; })();
    const head = byName('head'), scarf3 = byName('scarf_3'), earL = byName('ear_L'), earR = byName('ear_R');
    const V = head.position.constructor;
    const DECK_Y = -0.19; // deck top in rider (COM) space: deckHeight - rideHeight
    const out: Record<string, { tongue: number; scarfBehind: number; scarfUp: number; earUp: number; nan: boolean }> = {};
    // Tongue centre in HEAD space at rest (bind pose) = the reference spot in the mouth.
    root.updateMatrixWorld(true);
    tongueMesh.geometry.computeBoundingBox();
    const headInv = () => head.matrixWorld.clone().invert();
    const tongueInHead = () => tongueMesh.geometry.boundingBox.getCenter(new V()).applyMatrix4(tongueMesh.matrixWorld).applyMatrix4(headInv());
    v.setState('idle');
    v.avatar.springsEnabled = false;
    v.step(1 / 60);
    root.updateMatrixWorld(true);
    const ref = tongueInHead();
    v.avatar.springsEnabled = true;
    for (const s of states) {
      v.setState(s);
      const worst = { tongue: 0, scarfBehind: -1, scarfUp: 9, earUp: 9, nan: false };
      for (let i = 0; i < 180; i++) {
        v.step(1 / 60);
        if (i % 5) continue;
        root.updateMatrixWorld(true);
        const inv = root.matrixWorld.clone().invert();
        const local = (o: any) => new V().setFromMatrixPosition(o.matrixWorld).applyMatrix4(inv);
        worst.tongue = Math.max(worst.tongue, tongueInHead().distanceTo(ref));
        const h = local(head), sc = local(scarf3);
        worst.scarfBehind = Math.max(worst.scarfBehind, sc.z - h.z); // must stay negative (behind)
        worst.scarfUp = Math.min(worst.scarfUp, sc.y - DECK_Y); // height above the deck top
        worst.earUp = Math.min(worst.earUp, Math.min(local(earL).y, local(earR).y) - h.y);
        root.traverse((o: any) => { if (o.isBone && o.matrixWorld.elements.some((x: number) => !Number.isFinite(x))) worst.nan = true; });
      }
      out[s] = worst;
    }
    return out;
  }, STATES);
  for (const [s, w] of Object.entries(report)) {
    console.log(`[avatar] ${s.padEnd(10)} tongue drift ${w.tongue.toFixed(3)} m, scarf vs head z ${w.scarfBehind.toFixed(3)}, scarf min height ${w.scarfUp.toFixed(3)}, ear min above head ${w.earUp.toFixed(3)}`);
    expect(w.nan, s).toBe(false);
    expect(w.tongue, `${s}: tongue left the mouth`).toBeLessThan(0.035);
    expect(w.scarfBehind, `${s}: scarf tail swung in front of the head`).toBeLessThan(-0.05);
    expect(w.scarfUp, `${s}: scarf tail sank below the back`).toBeGreaterThan(0.25);
    expect(w.earUp, `${s}: ears dropped below the head bone`).toBeGreaterThan(0.0);
  }
});

test('avatar contact sheets (every state, body and face)', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 520, height: 520 });
  await page.goto('/#viewer');
  await page.waitForFunction(() => !!(window as any).__viewer, null, { timeout: 60_000 });
  await page.evaluate(() => { const v = (window as any).__viewer; v.stop(); });
  await page.addStyleTag({ content: '.viewer-bar { display: none !important; }' });
  for (const s of STATES) {
    const air = ['air', 'kickflip', 'spin'].includes(s);
    for (const [vn, yaw, at, body] of [['front', 0.15, 0.25, true], ['q34', 0.8, 0.45, true], ['side', 1.57, 0.7, true], ['face', 0.35, 0.9, false]] as const) {
      await page.evaluate(([s, yaw, at, body, air]) => {
        const v = (window as any).__viewer;
        v.setState(s);
        for (let i = 0; i < Math.round((at as number) * 60); i++) v.step(1 / 60);
        if (body) { v.target.set(0, air ? 0.7 : 0.35, 0); v.distance = 2.3; v.pitch = 0.12; }
        else { v.target.set(0, air ? 0.82 : 0.47, 0.2); v.distance = 0.95; v.pitch = 0.06; }
        v.yaw = yaw; v.render();
      }, [s, yaw, at, body, air]);
      await page.screenshot({ path: `test-results/viewer-${s}-${vn}.png` });
    }
  }
  expect(errors).toEqual([]);
});
