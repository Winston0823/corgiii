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

  // Ollie (spec §5.5)
  popSpeedMin: 3.3, // m/s along the pop direction with a quick tap
  popSpeedMax: 4.2, // with a full crouch charge
  crouchChargeMin: 0.12,
  crouchChargeMax: 0.4,
  popUpBlend: 0.25, // 0 = pop purely along support normal, 1 = purely world up
  coyoteTime: 0.07,
  jumpBufferTime: 0.1,
  popLockout: 0.12, // s after a pop during which contact cannot re-ground the board

  // Air (spec §5.5)
  airSteerAccel: 1.0,
  spinAccel: 22, // rad/s^2 while Q/E held
  maxSpinRate: 7.5, // rad/s
  spinDamping: 0.4, // 1/s, decay when Q/E released and no settle assist
  spinSettleGain: 6, // 1/s: released spins ease onto the next 180 (assist)
  spinSettleMaxDeg: 70, // assist only engages this close to the next 180
  flipRate: 15, // rad/s deck roll (kick/heelflip ~0.42 s per 360)
  shoveRate: 12, // rad/s deck yaw (pop shove-it)

  // Landing (spec §5.6); tilt values scaled by the assist preset
  cleanLandingTiltDeg: 20,
  wobbleLandingTiltDeg: 42,
  cleanHeadingDeg: 30, // board heading vs travel (fakie allowed)
  bailHeadingDeg: 62,
  flipCatchDeg: 30, // deck roll/yaw residual still counted as caught
  flipBailDeg: 60,
  wobbleImpactSpeed: 4.5,
  bailImpactSpeed: 7,
  wobbleTime: 0.45,
  landingYawAssistDeg: 15, // max heading correction toward travel on landing

  // Bail / recovery
  recoveryDelay: 0.7,
  recoveryTime: 0.35,
  bailDecel: 5,
  safePoseInterval: 0.5,

  // Grinds (spec §5.7)
  grindCaptureDistance: 0.12,
  grindHeadingTolDeg: 25,
  grindMinSpeed: 0.6,
  grindCaptureBlend: 0.08,
  grindFriction5050: 0.06, // equivalent friction coefficient along the rail
  grindFrictionSlide: 0.18,
  grindRecaptureCooldown: 0.4,
  grindDeckClearance: 0.2, // COM height above the rail top while grinding

  // Drop-in (spec §5.4: deliberate, not a teleport). Rolling slowly off a flat deck onto a steep
  // transition wall pivots the board over the coping along a short arc (energy conserved).
  dropInMaxSpeed: 4.5, // m/s; faster than this you air off the lip instead
  dropInMinWallDeg: 50, // wall below the lip must be at least this steep
  dropInDeckMaxDeg: 20, // ...and the rider must come from (near) flat deck
  dropInGrace: 0.3, // s: wheels stay on a vertical extension without counting as air

  // Manual (spec §5.7)
  manualPitchDeg: 11,
  manualMinSpeed: 1.0,
  manualExtraDecel: 0.35,
  manualInstability: 3.0, // 1/s^2: balance angle grows unless corrected
  manualControl: 5.0, // rad/s^2 per unit W/S input
  manualLimit: 1.0, // balance units before falling out of the manual

  // Reset
  resetBelowY: -8,
} as const;

export type PhysicsConfig = typeof physicsConfig;

/** Assist presets change forgiveness, never the underlying laws (spec §5.9). */
export const assistPresets = {
  flow: { landingAssist: 1.0, pumpTimingWindowScale: 1.3, landingTiltScale: 1.25, railCaptureScale: 1.6, autoGrind: true, manualAssist: 0.5, spinSettle: 1 },
  precision: { landingAssist: 0.5, pumpTimingWindowScale: 0.8, landingTiltScale: 0.85, railCaptureScale: 1.0, autoGrind: false, manualAssist: 0, spinSettle: 0.5 },
} as const;

/** Surface profiles vary smoothly (spec §5.3). Multipliers on rolling resistance and grip. */
export const surfaceProfiles: Record<string, { roll: number; grip: number; transition?: boolean }> = {
  concrete: { roll: 1.0, grip: 1.0 },
  painted: { roll: 0.9, grip: 0.95, transition: true },
  wood: { roll: 0.85, grip: 0.95 },
  metal: { roll: 0.7, grip: 0.8 },
  grass: { roll: 8.0, grip: 1.1 },
  // Park (P6) surfaces.
  deckTile: { roll: 1.0, grip: 1.0 },
  courseTop: { roll: 1.0, grip: 1.0 },
  stone: { roll: 1.1, grip: 1.0 },
  poolPaint: { roll: 0.9, grip: 0.95, transition: true },
  pinkPaint: { roll: 0.9, grip: 0.95, transition: true },
  bark: { roll: 1.0, grip: 1.0 },
  hedge: { roll: 8.0, grip: 1.1 },
};
