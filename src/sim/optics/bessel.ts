/**
 * Bessel function of the first kind, order 1 (polynomial approximations from
 * Abramowitz & Stegun 9.4.4 and 9.4.6; absolute error below 1e-7).
 */
export function besselJ1(x: number): number {
  const ax = Math.abs(x)
  if (ax <= 3) {
    const y = (x / 3) ** 2
    return x * (0.5 + y * (-0.56249985 + y * (0.21093573 + y * (-0.03954289
      + y * (0.00443319 + y * (-0.00031761 + y * 0.00001109))))))
  }
  const y = 3 / ax
  const f1 = 0.79788456 + y * (0.00000156 + y * (0.01659667 + y * (0.00017105
    + y * (-0.00249511 + y * (0.00113653 - y * 0.00020033)))))
  const t1 = ax - 2.35619449 + y * (0.12499612 + y * (0.0000565 + y * (-0.00637879
    + y * (0.00074348 + y * (0.00079824 - y * 0.00029166)))))
  const r = (f1 * Math.cos(t1)) / Math.sqrt(ax)
  return x < 0 ? -r : r
}
