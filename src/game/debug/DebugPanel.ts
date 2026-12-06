import { BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments, Scene } from 'three';
import type { SimSnapshot } from '../core/Simulation';

/**
 * Dev overlay (spec §13): speed, contacts, normal, local velocity, energy, state, step
 * count, frame time. Plain DOM updated at ~10 Hz so it never costs per-frame layout.
 * Also draws probe rays (green = support, orange = hit not support, grey = miss) and the
 * support normal (blue) in 3D.
 */
export class DebugPanel {
  readonly el: HTMLDivElement;
  visible = false;
  private acc = 0;
  private readonly lines: LineSegments;
  private readonly pos = new Float32Array(5 * 2 * 3);
  private readonly col = new Float32Array(5 * 2 * 3);
  private frameMs: number[] = [];

  constructor(parent: HTMLElement, scene: Scene) {
    this.el = document.createElement('div');
    this.el.className = 'debug-panel';
    this.el.setAttribute('aria-live', 'off');
    parent.appendChild(this.el);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('color', new BufferAttribute(this.col, 3));
    this.lines = new LineSegments(g, new LineBasicMaterial({ vertexColors: true, depthTest: false }));
    this.lines.renderOrder = 999;
    this.lines.frustumCulled = false;
    scene.add(this.lines);
    this.setVisible(false);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.el.style.display = v ? 'block' : 'none';
    this.lines.visible = v;
  }

  update(s: SimSnapshot, frameDt: number, stepsThisFrame: number, extra: Record<string, string | number>): void {
    this.frameMs.push(frameDt * 1000);
    if (this.frameMs.length > 120) this.frameMs.shift();
    if (!this.visible) return;
    for (let i = 0; i < 4; i++) {
      const p = s.probes[i];
      this.pos.set([p.origin.x, p.origin.y, p.origin.z, p.point.x, p.point.y, p.point.z], i * 6);
      const c = p.support ? [0.2, 0.9, 0.3] : p.hit ? [1, 0.6, 0.1] : [0.5, 0.5, 0.5];
      this.col.set([...c, ...c], i * 6);
    }
    const n = s.supportNormal, o = s.position;
    this.pos.set([o.x, o.y, o.z, o.x + n.x * 0.6, o.y + n.y * 0.6, o.z + n.z * 0.6], 24);
    this.col.set([0.2, 0.5, 1, 0.2, 0.5, 1], 24);
    this.lines.geometry.attributes.position.needsUpdate = true;
    this.lines.geometry.attributes.color.needsUpdate = true;

    this.acc += frameDt;
    if (this.acc < 0.1) return;
    this.acc = 0;
    const sorted = [...this.frameMs].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    const f = (v: number, d = 2) => v.toFixed(d);
    const rows: Array<[string, string]> = [
      ['state', s.state],
      ['speed', `${f(s.speed)} m/s (${f(s.speed * 3.6, 1)} km/h)`],
      ['velocity', `${f(s.velocity.x)} ${f(s.velocity.y)} ${f(s.velocity.z)}`],
      ['contacts', `${s.contacts}/4  surface ${s.surface}`],
      ['normal', `${f(n.x)} ${f(n.y)} ${f(n.z)}`],
      ['load', `${f(s.load / (16 * 9.81))} g`],
      ['slip', `${f(s.slip)} m/s`],
      ['curvature', `${f(s.curvature)} 1/m`],
      ['energy', `${f(s.energy, 1)} J  pump ${f(s.pumpWork, 1)}  push ${f(s.pushWork, 1)}`],
      ['tick', `${s.tick}  steps/frame ${stepsThisFrame}`],
      ['frame', `median ${f(med, 1)} ms  p95 ${f(p95, 1)} ms`],
      ...Object.entries(extra).map(([k, v]) => [k, String(v)] as [string, string]),
    ];
    this.el.innerHTML = rows.map(([k, v]) => `<div><b>${k}</b><span>${v}</span></div>`).join('');
  }

  dispose(): void {
    this.el.remove();
    this.lines.geometry.dispose();
    (this.lines.material as LineBasicMaterial).dispose();
  }
}
