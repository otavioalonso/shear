import { FIDUCIAL, criticalDensity, type Cosmology } from './distances'

/**
 * The dark matter halo of Navarro, Frenk & White (1997):
 * ρ = ρs / ((r/rs)(1 + r/rs)²), seen from the side as a gravitational lens
 * (Bartelmann 1996; Wright & Brainerd 2000, ApJ 534, 34).
 */
export interface Halo {
  /** Mass inside r200, solar masses: where the mean density is 200 times the critical one. */
  m200: number
  /** Concentration r200 / rs. */
  c200: number
  z: number
}

const enclosed = (x: number) => Math.log(1 + x) - x / (1 + x)

export interface HaloShape { r200: number, rs: number, rhos: number } // Mpc, Mpc, solar masses per Mpc³
export function haloShape(h: Halo, cosmo: Cosmology = FIDUCIAL): HaloShape {
  const rho = criticalDensity(h.z, cosmo)
  const r200 = Math.cbrt((3 * h.m200) / (800 * Math.PI * rho)), rs = r200 / h.c200
  return { r200, rs, rhos: h.m200 / (4 * Math.PI * rs ** 3 * enclosed(h.c200)) }
}

/** Mass inside r over the mass inside r200, x = r / rs. */
export const massFraction = (x: number, c200: number) => enclosed(x) / enclosed(c200)

/** The concentration c200 of a halo whose M500 / M200 is given (by bisection: the ratio grows with it). */
export function concentrationFrom(m500over200: number): number {
  const ratio = (c: number) => {
    // x500: where the mean density is 500: 500 x³ / 200 c³ = m(x)/m(c).
    let lo = 0, hi = c
    for (let k = 0; k < 60; k++) { const x = (lo + hi) / 2; if (enclosed(x) / x ** 3 > (2.5 * enclosed(c)) / c ** 3) lo = x; else hi = x }
    return enclosed(lo) / enclosed(c)
  }
  let lo = 0.1, hi = 50
  for (let k = 0; k < 60; k++) { const c = (lo + hi) / 2; if (ratio(c) < m500over200) lo = c; else hi = c }
  return lo
}

/** arccosh(1/x)/√(1−x²) inside, arccos(1/x)/√(x²−1) outside: 1 at x = 1. */
function arc(x: number): number {
  const d = 1 - x * x
  if (Math.abs(d) < 1e-6) return 1 + d / 3
  return d > 0 ? Math.acosh(1 / x) / Math.sqrt(d) : Math.acos(1 / x) / Math.sqrt(-d)
}

/** Surface density at x = R / rs, and its mean inside x, both over ρs rs. */
export function surfaceDensity(x: number): { at: number, mean: number } {
  const y = Math.max(x, 1e-6), d = y * y - 1, a = arc(y)
  return { at: Math.abs(d) < 1e-4 ? 2 / 3 : (2 * (1 - a)) / d, mean: (4 * (Math.log(y / 2) + a)) / (y * y) }
}
