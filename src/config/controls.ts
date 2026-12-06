import type { Action } from '../game/input/actions';

/** Default keyboard bindings (spec §6). KeyboardEvent.code values. Remappable later. */
export const defaultKeyBindings: Record<string, Action> = {
  KeyW: 'push',
  ArrowUp: 'push',
  KeyS: 'brake',
  ArrowDown: 'brake',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  Space: 'ollie',
  ShiftLeft: 'pump',
  ShiftRight: 'pump',
  KeyQ: 'spinLeft',
  KeyE: 'spinRight',
  KeyF: 'flip',
  KeyG: 'grind',
  KeyC: 'manual',
  KeyR: 'reset',
  Escape: 'pause',
  Backquote: 'debug',
  Digit1: 'spawnNext',
};

/** Standard-mapping gamepad bindings (provisional, spec §6). */
export const defaultPadButtons: Record<number, Action> = {
  0: 'ollie', // A / Cross
  1: 'brake', // B / Circle
  2: 'push', // X / Square
  3: 'grind', // Y / Triangle
  4: 'spinLeft', // LB
  5: 'spinRight', // RB
  6: 'pump', // LT
  7: 'pump', // RT
  8: 'reset', // Back/Select
  9: 'pause', // Start
};

export const gamepadConfig = { deadzone: 0.18, steerExponent: 1.4 } as const;
