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

  it('a deflected analog stick steers; digital keys steer when it is idle; clear() releases everything (blur)', () => {
    const s = new InputState();
    s.setAnalogSteer(0.4);
    expect(s.consumeFrame(emptyFrame()).steer).toBeCloseTo(0.4);
    s.setAnalogSteer(null);
    s.press('left', 0);
    expect(s.consumeFrame(emptyFrame()).steer).toBe(-1);
    s.setAnalogSteer(0.4);
    s.press('pump', 0);
    s.clear();
    const f = s.consumeFrame(emptyFrame());
    expect(f.held).toBe(0);
    expect(wasReleased(f, 'pump')).toBe(true);
    expect(f.steer).toBe(0);
  });

  it('an action stays held while any source holds it', () => {
    const s = new InputState();
    s.press('push', 0, 'kb');
    s.press('push', 0, 'pad2');
    s.release('push', 'kb');
    expect(isHeld(s.consumeFrame(emptyFrame()), 'push')).toBe(true);
    s.release('push', 'pad2');
    const f = s.consumeFrame(emptyFrame());
    expect(isHeld(f, 'push')).toBe(false);
    expect(wasReleased(f, 'push')).toBe(true);
  });

  it('toggle mode: press toggles, key-up is ignored', () => {
    const s = new InputState();
    s.toggles.add('pump');
    s.press('pump', 0);
    s.release('pump');
    expect(isHeld(s.consumeFrame(emptyFrame()), 'pump')).toBe(true);
    s.press('pump', 10);
    s.release('pump');
    const f = s.consumeFrame(emptyFrame());
    expect(isHeld(f, 'pump')).toBe(false);
    expect(wasReleased(f, 'pump')).toBe(true);
  });
});
