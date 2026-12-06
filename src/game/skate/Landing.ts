import { Vector3 } from 'three';
import { RAD2DEG } from './rotation';

export type LandingQuality = 'clean' | 'wobble' | 'bail';

export interface LandingInput {
  /** Rider/board up axis (without the deck flip offset). */
  boardUp: Vector3;
  /** Board forward axis. */
  boardFwd: Vector3;
  /** Surface normal at touchdown. */
  normal: Vector3;
  velocity: Vector3;
  /** Deck roll residual from a flip (rad, 0 = wheels down). */
  rollResidual: number;
  /** Deck yaw residual from a shove-it, modulo pi (rad). */
  yawResidual: number;
  /** Speed into the surface (m/s, >= 0). */
  impactSpeed: number;
  /** Residual air spin rate (rad/s). */
  spinRate: number;
}

export interface LandingThresholds {
  cleanLandingTiltDeg: number;
  wobbleLandingTiltDeg: number;
  cleanHeadingDeg: number;
  bailHeadingDeg: number;
  flipCatchDeg: number;
  flipBailDeg: number;
  wobbleImpactSpeed: number;
  bailImpactSpeed: number;
}

const tmp = new Vector3();

/**
 * Landing judgement (spec §5.6): board-up vs surface normal, heading vs travel (fakie is
 * fine), whether a flip was caught, impact speed and leftover spin. Pure function so
 * thresholds are unit-testable. Worst criterion wins.
 */
export function evaluateLanding(i: LandingInput, t: LandingThresholds, tiltScale = 1): { quality: LandingQuality; reasons: string[] } {
  const reasons: string[] = [];
  let worst: LandingQuality = 'clean';
  const mark = (q: LandingQuality, why: string) => {
    reasons.push(why);
    if (q === 'bail' || (q === 'wobble' && worst === 'clean')) worst = q;
  };
  const tilt = Math.acos(Math.max(-1, Math.min(1, i.boardUp.dot(i.normal)))) * RAD2DEG;
  if (tilt > t.wobbleLandingTiltDeg * tiltScale) mark('bail', `tilt ${tilt.toFixed(0)}°`);
  else if (tilt > t.cleanLandingTiltDeg * tiltScale) mark('wobble', `tilt ${tilt.toFixed(0)}°`);

  const vt = tmp.copy(i.velocity).addScaledVector(i.normal, -i.velocity.dot(i.normal));
  if (vt.lengthSq() > 1) {
    vt.normalize();
    const f = i.boardFwd.clone().addScaledVector(i.normal, -i.boardFwd.dot(i.normal)).normalize();
    const heading = Math.acos(Math.min(1, Math.abs(f.dot(vt)))) * RAD2DEG; // abs: fakie allowed
    if (heading > t.bailHeadingDeg) mark('bail', `sideways ${heading.toFixed(0)}°`);
    else if (heading > t.cleanHeadingDeg) mark('wobble', `heading ${heading.toFixed(0)}°`);
  }

  const roll = Math.abs(i.rollResidual) * RAD2DEG;
  const yaw = Math.abs(i.yawResidual) * RAD2DEG;
  const flip = Math.max(roll, yaw);
  if (flip > t.flipBailDeg) mark('bail', `board not caught ${flip.toFixed(0)}°`);
  else if (flip > t.flipCatchDeg) mark('wobble', `late catch ${flip.toFixed(0)}°`);

  if (i.impactSpeed > t.bailImpactSpeed) mark('bail', `impact ${i.impactSpeed.toFixed(1)} m/s`);
  else if (i.impactSpeed > t.wobbleImpactSpeed) mark('wobble', `impact ${i.impactSpeed.toFixed(1)} m/s`);

  if (Math.abs(i.spinRate) > 4) mark('wobble', 'still spinning');
  return { quality: worst, reasons };
}
