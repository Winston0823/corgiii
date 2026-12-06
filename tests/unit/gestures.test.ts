import { describe, expect, it } from 'vitest';
import { FlickRecognizer, type GestureEvent, type StickSample } from '../../src/game/input/Gestures';

const run = (samples: StickSample[]) => {
  const r = new FlickRecognizer();
  const out: GestureEvent[] = [];
  for (const s of samples) r.feed(s, out);
  return out.map((e) => `${e.type === 'press' ? '+' : '-'}${e.action}`);
};

/** Samples at a given poll interval (ms) along a path of [t, x, y]. */
const path = (pts: Array<[number, number, number]>, every: number) => {
  const out: StickSample[] = [];
  for (let t = pts[0][0]; t <= pts[pts.length - 1][0]; t += every) {
    const i = pts.findIndex((p) => p[0] > t);
    const [t0, x0, y0] = pts[Math.max(0, (i < 0 ? pts.length : i) - 1)];
    const [t1, x1, y1] = pts[i < 0 ? pts.length - 1 : i];
    const k = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
    out.push({ t, x: x0 + (x1 - x0) * k, y: y0 + (y1 - y0) * k });
  }
  return out;
};

describe('FlickRecognizer', () => {
  it('down then fast flick up = crouch then ollie, at 60 Hz and at 250 Hz polling', () => {
    for (const every of [16, 4]) {
      const ev = run(path([[0, 0, 0], [50, 0, 1], [400, 0, 1], [500, 0, -1], [520, 0, -1]], every));
      expect(ev).toEqual(['+pump', '+ollie', '-ollie', '-pump']);
    }
  });

  it('flick through the left side adds a kickflip at the pop', () => {
    const ev = run(path([[0, 0, 1], [300, 0, 1], [360, -0.8, 0], [420, 0, -1]], 16));
    expect(ev).toEqual(['+pump', '+flip', '+left', '+ollie', '-ollie', '-pump', '-left', '-flip']);
  });

  it('slow return to centre just stands up (no ollie)', () => {
    const ev = run(path([[0, 0, 1], [300, 0, 1], [900, 0, 0]], 16));
    expect(ev).toEqual(['+pump', '-pump']);
  });
});
