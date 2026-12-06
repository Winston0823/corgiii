/** Wrap an angle to (-pi, pi]. */
export function wrapPi(a: number): number {
  const t = (a + Math.PI) % (2 * Math.PI);
  return (t <= 0 ? t + 2 * Math.PI : t) - Math.PI;
}

/** Signed distance of `a` from the nearest multiple of `period` (in (-period/2, period/2]). */
export function residual(a: number, period: number): number {
  const r = a - Math.round(a / period) * period;
  return Math.abs(r - period / 2) < 1e-12 ? period / 2 : r;
}

export const RAD2DEG = 180 / Math.PI;
export const DEG2RAD = Math.PI / 180;
