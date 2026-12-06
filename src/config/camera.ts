/** Camera profiles (spec §6). Platforming: wider framing, less lag; physics unchanged. */
export const cameraProfiles = {
  skate: {
    distance: 3.5,
    height: 1.7,
    lookHeight: 0.55,
    lookAhead: 0.35, // s of horizontal velocity lookahead
    positionTau: 0.12,
    targetTau: 0.06,
    headingTau: 0.35,
    maxHeadingRate: 2.4, // rad/s: no sudden 180 flips when riding fakie
    airLandingLook: 0.45, // s ahead along the ballistic path while airborne
  },
  platforming: {
    distance: 4.6,
    height: 2.3,
    lookHeight: 0.6,
    lookAhead: 0.45,
    positionTau: 0.06,
    targetTau: 0.04,
    headingTau: 0.25,
    maxHeadingRate: 3.2,
    airLandingLook: 0.55,
  },
} as const;
export type CameraProfileName = keyof typeof cameraProfiles;

export const cameraConfig = {
  fov: 60,
  near: 0.05,
  far: 400,
  minSpeedForVelocityHeading: 1.2,
  flatNormalY: 0.8, // follow travel only on flat-ish ground; hold heading on ramps/walls
  collisionRadius: 0.2,
  minDistance: 0.6,
  pullInTau: 0.03,
  easeOutTau: 0.4,
  orbitGrace: 1.6, // s after manual orbit before easing back behind the rider
  orbitReturnTau: 0.6,
  recenterTau: 0.12,
  orbitPitchMin: -0.35,
  orbitPitchMax: 1.1,
  mouseRadPerPx: 0.0042,
  speedFovGain: 0.5, // deg per m/s above speedFovStart (off with reduced motion)
  speedFovStart: 6,
  speedFovMax: 6,
} as const;
