// Packs every .glb under a build dir into <file>.b64.json for hosts that cannot serve .glb.
// Usage: node scripts/pack-glb.mjs <dir>
import { readdirSync, readFileSync, writeFileSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
for (const f of walk(process.argv[2]).filter((f) => f.endsWith('.glb'))) {
  writeFileSync(f + '.b64.json', JSON.stringify({ glb: readFileSync(f).toString('base64') }));
  rmSync(f);
  console.log('packed', f);
}
