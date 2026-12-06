/** Skate state machine names (spec §5.8). P1 implements Spawn/Grounded/Crouched/Airborne. */
export type SkateStateName =
  | 'Spawn'
  | 'Grounded'
  | 'Crouched'
  | 'Airborne'
  | 'Grinding'
  | 'Manual'
  | 'Bail'
  | 'Recovery';
