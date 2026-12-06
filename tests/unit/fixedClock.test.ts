import { describe, expect, it } from 'vitest';
import { FixedClock } from '../../src/game/core/FixedClock';

const mk = () => new FixedClock({ hz: 60, maxStepsPerFrame: 4, maxFrameDelta: 0.25 });

describe('FixedClock', () => {
  it.each([30, 60, 120, 144])('runs ~60 steps per second at %i Hz render', (fps) => {
    const c = mk();
    let steps = 0;
    for (let i = 0; i < fps; i++) steps += c.advance(1 / fps);
    expect(Math.abs(steps - 60)).toBeLessThanOrEqual(1);
  });

  it('caps steps per frame and drops excess time (no spiral of death)', () => {
    const c = mk();
    expect(c.advance(0.2)).toBe(4);
    expect(c.advance(1 / 60)).toBe(1);
  });

  it('caps a long frame delta', () => {
    const c = mk();
    expect(c.advance(5)).toBe(4);
    expect(c.droppedTime).toBeGreaterThan(0);
  });

  it('pause stops time and resume does not accumulate the hidden interval', () => {
    const c = mk();
    c.advance(0.01);
    c.pause();
    expect(c.advance(1)).toBe(0);
    c.resume();
    expect(c.alpha).toBe(0);
    expect(c.advance(1 / 60)).toBe(1);
  });

  it('alpha stays in [0,1]', () => {
    const c = mk();
    for (let i = 0; i < 100; i++) {
      c.advance(0.007 + (i % 3) * 0.004);
      expect(c.alpha).toBeGreaterThanOrEqual(0);
      expect(c.alpha).toBeLessThanOrEqual(1);
    }
  });
});
