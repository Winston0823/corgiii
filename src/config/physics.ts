/**
 * Skate physics tuning (spec §5.9). These are hypotheses to be tuned by playtest,
 * not measurements of any commercial game. All values SI: m, s, kg, rad.
 * Keep every gameplay constant here (or in another config file), never inline.
 */
export const physicsConfig = {
  fixedHz: 60,
  maxStepsPerFrame: 4,
  maxFrameDelta: 0.25,
  gravity: 9.81,

  // Body
  mass: 16,
  boardLength: 0.8,
  boardWidth: 0.23,
  wheelbase: 0.48,
  wheelRadius: 0.035,
  trackWidth: 0.16, // lateral probe spacing (wheel to wheel)
  /** Centre of mass height above the riding surface at rest (board + corgi). */
  rideHeight: 0.3,
  /** Deck top height above the surface (wheels + trucks). */
  deckHeight: 0.11,
  /** Ball collider for walls and hard impacts; sits above the surface while suspended. */
  bodyRadius: 0.21,

  // Suspension (per-probe spring/damper, force-clamped)
  suspensionHz: 5.0,
  suspensionDampingRatio: 0.9,
  probeReach: 0.22, // extra ray length beyond rideHeight to stay grounded on bumps
  maxSuspensionForceG: 9, // per whole body, in multiples of m*g
  maxSupportAngleDeg: 50, // hit normal vs board-up; steeper hits are walls, not support
  compatibleNormalDeg: 35, // probes whose normals differ more are not averaged together
  alignRate: 18, // rad/s max board re-orientation toward support frame on ground
  airAlignRate: 5, // rad/s landing alignment assist near a surface while airborne
  landingAssistDistance: 0.9,

  // Rolling
  rollingDecel: 0.18,
  dragCoeff: 0.0045, // per metre: a = k v^2
  softSpeedCap: 14,
  softCapStrength: 0.35, // extra a = s (v - cap)^2 above the cap
  brakeDecel: 3.2,

  // Push
  pushTargetSpeed: 6,
  pushSpeedIncrement: 1.1,
  pushDuration: 0.28,
  pushInterval: 0.45,
  pushBufferTime: 0.2,

  // Steering
  maxSteerAngleDeg: 24,
  highSpeedSteerAngleDeg: 9,
  steerSpeedFalloff: 10, // speed at which max steer angle reaches the high-speed value
  maxYawRate: 3.2,
  steerResponse: 0.07, // s, time constant of steer input smoothing
  kickturnSpeed: 0.7, // below this |v|, steer input pivots the board (explicit kickturn)
  kickturnYawRate: 2.4,

  // Grip
  lateralGrip: 0.8, // equivalent friction coefficient
  slipVisualThreshold: 0.6, // m/s lateral slip to flag a powerslide

  // Pump (spec §5.4: deltaE = maxWork * timing * curvature * contact)
  maxPumpWork: 35,
  pumpCooldown: 0.35,
  pumpCrouchMin: 0.12,
  pumpCrouchIdeal: [0.18, 0.7] as [number, number],
  pumpCrouchMax: 1.2,
  pumpCurvatureRef: 0.45, // 1/m; curvature at which curvatureWeight reaches 1 (~2.2 m radius)
  pumpCurvatureDeadzone: 0.08, // 1/m; flatter than ~12 m radius yields nothing
  curvatureFilterTau: 0.06,
  autoPumpFraction: 0, // optional assist (0 = off)

  // Air
  airDrag: 0.002,

  // Reset
  resetBelowY: -8,
} as const;

export type PhysicsConfig = typeof physicsConfig;

/** Assist presets change forgiveness, never the underlying laws (spec §5.9). */
export const assistPresets = {
  flow: { landingAssist: 1.0, pumpTimingWindowScale: 1.3 },
  precision: { landingAssist: 0.5, pumpTimingWindowScale: 0.8 },
} as const;

/** Surface profiles vary smoothly (spec §5.3). Multipliers on rolling resistance and grip. */
export const surfaceProfiles: Record<string, { roll: number; grip: number }> = {
  concrete: { roll: 1.0, grip: 1.0 },
  painted: { roll: 0.9, grip: 0.95 },
  wood: { roll: 0.85, grip: 0.95 },
  metal: { roll: 0.7, grip: 0.8 },
  grass: { roll: 8.0, grip: 1.1 },
};
