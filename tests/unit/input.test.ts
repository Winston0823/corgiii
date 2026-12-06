import { describe, expect, it } from 'vitest';
import { InputState } from '../../src/game/input/InputState';
import { emptyFrame, isHeld, wasPressed, wasReleased } from '../../src/game/input/actions';

describe('InputState', () => {
  it('latches a tap shorter than a tick until consumed', () => {
    const s = new InputState();
    s.press('ollie', 1);
    s.release('ollie');
    const f = s.consumeFrame(emptyFrame());
    expect(wasPressed(f, 'ollie')).toBe(true);
    expect(wasReleased(f, 'ollie')).toBe(true);
    expect(isHeld(f, 'ollie')).toBe(false);
    const g = s.consumeFrame(emptyFrame());
    expect(g.pressed).toBe(0);
    expect(g.released).toBe(0);
  });

  it('edges are consumed by exactly one tick; held persists', () => {
    const s = new InputState();
    s.press('push', 0);
    const a = s.consumeFrame(emptyFrame());
    const b = s.consumeFrame(emptyFrame());
    expect(wasPressed(a, 'push')).toBe(true);
    expect(wasPressed(b, 'push')).toBe(false);
    expect(isHeld(b, 'push')).toBe(true);
  });

  it('ignores key repeat', () => {
    const s = new InputState();
    s.press('push', 0);
    s.consumeFrame(emptyFrame());
    s.press('push', 10);
    expect(wasPressed(s.consumeFrame(emptyFrame()), 'push')).toBe(false);
  });

  it('digital steer overrides analog; clear() releases everything (blur)', () => {
    const s = new InputState();
    s.setAnalogSteer(0.4);
    expect(s.consumeFrame(emptyFrame()).steer).toBeCloseTo(0.4);
    s.press('left', 0);
    expect(s.consumeFrame(emptyFrame()).steer).toBe(-1);
    s.press('pump', 0);
    s.clear();
    const f = s.consumeFrame(emptyFrame());
    expect(f.held).toBe(0);
    expect(wasReleased(f, 'pump')).toBe(true);
    expect(f.steer).toBe(0);
  });
});
