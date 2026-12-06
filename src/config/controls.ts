import type { Action } from '../game/input/actions';

/**
 * Default keyboard bindings (spec §6), KeyboardEvent.code -> action. Fully remappable
 * through settings. Context conflicts are resolved explicitly in the motor:
 *  - W/S push/brake on the ground; with F held in the air they are shove-its;
 *    with C held they enter and balance manuals (push/brake suppressed).
 *  - A/D carve on the ground; with F held in the air they are kick/heelflips,
 *    otherwise a small bounded air drift.
 *  - Space is only the ollie; Shift is only the pump crouch (no simplified merge by default).
 */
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
  KeyV: 'recenter',
  Escape: 'pause',
  Backquote: 'debug',
  Digit1: 'spawnNext',
};

/**
 * Standard-mapping gamepad buttons -> actions (provisional, spec §6). A button may drive
 * several actions. Never requires analog input for core tricks: the left stick also acts
 * as digital directions (left/right always; up/down = push/brake while Flip or Manual is held).
 */
export const defaultPadButtons: Record<number, Action[]> = {
  0: ['ollie'], // A / Cross
  1: ['brake'], // B / Circle
  2: ['push'], // X / Square
  3: ['grind'], // Y / Triangle
  4: ['spinLeft'], // LB
  5: ['spinRight'], // RB
  6: ['pump'], // LT
  7: ['flip'], // RT
  8: ['reset'], // Back / Select
  9: ['pause'], // Start
  10: ['recenter'], // L3
  13: ['manual'], // D-pad down
};

export const gamepadConfig = {
  deadzone: 0.18,
  steerExponent: 1.4,
  digitalOn: 0.6, // stick -> digital press threshold
  digitalOff: 0.4, // hysteresis release threshold
  cameraStickRate: 2.6, // rad/s at full right-stick deflection
} as const;
