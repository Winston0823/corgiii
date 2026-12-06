export const ACTIONS = [
  'push', 'brake', 'left', 'right', 'ollie', 'pump', 'spinLeft', 'spinRight',
  'flip', 'grind', 'manual', 'reset', 'pause', 'debug', 'spawnNext', 'recenter',
] as const;

/** Player-facing names for the controls guide and rebinding UI. */
export const actionLabels: Record<Action, string> = {
  push: 'Push (air: shove-it with flip)', brake: 'Brake (air: shove-it with flip)', left: 'Carve left', right: 'Carve right',
  ollie: 'Ollie (hold, release)', pump: 'Crouch / pump', spinLeft: 'Spin left', spinRight: 'Spin right',
  flip: 'Flip modifier', grind: 'Grind', manual: 'Manual modifier', reset: 'Reset', pause: 'Pause',
  debug: 'Debug overlay', spawnNext: 'Next lab spot', recenter: 'Recenter camera',
};

/** Actions a player may remap (pause stays on Esc / Start so menus are always reachable). */
export const REMAPPABLE: Action[] = ['push', 'brake', 'left', 'right', 'ollie', 'pump', 'spinLeft', 'spinRight', 'flip', 'grind', 'manual', 'reset', 'recenter', 'spawnNext', 'debug'];
export type Action = (typeof ACTIONS)[number];

export const actionBit: Record<Action, number> = Object.fromEntries(
  ACTIONS.map((a, i) => [a, 1 << i]),
) as Record<Action, number>;

/**
 * One simulation tick worth of input. Plain data so it can be recorded and
 * replayed deterministically (spec §13).
 */
export interface ActionFrame {
  held: number;
  pressed: number;
  released: number;
  /** -1 (left) .. +1 (right); analog when a gamepad is active. */
  steer: number;
}

export const emptyFrame = (): ActionFrame => ({ held: 0, pressed: 0, released: 0, steer: 0 });

export const isHeld = (f: ActionFrame, a: Action) => (f.held & actionBit[a]) !== 0;
export const wasPressed = (f: ActionFrame, a: Action) => (f.pressed & actionBit[a]) !== 0;
export const wasReleased = (f: ActionFrame, a: Action) => (f.released & actionBit[a]) !== 0;
