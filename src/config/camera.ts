export const cameraConfig = {
  distance: 3.5,
  height: 1.7,
  fov: 60,
  near: 0.05,
  far: 400,
  lookAhead: 0.35, // s of velocity lookahead
  lookHeight: 0.55,
  positionTau: 0.12,
  targetTau: 0.06,
  headingTau: 0.35,
  minSpeedForVelocityHeading: 1.0,
  collisionRadius: 0.2,
  pullInTau: 0.03,
  easeOutTau: 0.4,
} as const;
