/**
 * Thin atmospheres of cold worlds.
 *
 * The world's air is nitrogen in vapour-pressure equilibrium with its surface
 * nitrogen ice (as on Pluto and Triton): the surface pressure follows from
 * the ice temperature, not from a free choice. Haze (organic aerosols formed
 * from methane by solar UV) gives the sky its faint blue glow.
 */

export const BOLTZMANN = 1.380649e-23 // J/K
export const AMU = 1.66053907e-27      // kg
export const GAS_CONSTANT = 8.314462618 // J/(mol K)

export interface AtmosphereParams {
  /** Surface temperature of the ice and the lower air (K). */
  temperature: number
  /** Mean molecular mass (amu): 28 for nitrogen. */
  molecularMass: number
  /** Vertical optical depth of the haze at 550 nm. */
  hazeDepth: number
  /** Haze scale height (m). */
  hazeScaleHeight: number
  /** Ångström exponent: haze optical depth ∝ λ^−α (small particles scatter blue more). */
  hazeAngstrom: number
  /** Henyey–Greenstein asymmetry of the haze phase function (forward scattering > 0). */
  hazeAsymmetry: number
}

/**
 * Vapour pressure of nitrogen ice (Pa) at temperature T (K), from the
 * Clausius–Clapeyron relation anchored at nitrogen's triple point (63.15 K,
 * 12.52 kPa), with a sublimation enthalpy of 6.79 kJ/mol. Gives 1.3 Pa at
 * 37 K, Pluto's surface pressure measured by New Horizons (about 1 Pa).
 */
export function nitrogenVaporPressure(T: number): number {
  const L = 6790
  return 12520 * Math.exp((-L / GAS_CONSTANT) * (1 / T - 1 / 63.15))
}

/** Surface pressure (Pa): vapour equilibrium with nitrogen ice. */
export function surfacePressure(atm: AtmosphereParams): number {
  return nitrogenVaporPressure(atm.temperature)
}

/** Pressure scale height (m): H = kT / (m g). */
export function scaleHeight(atm: AtmosphereParams, surfaceGravity: number): number {
  return (BOLTZMANN * atm.temperature) / (atm.molecularMass * AMU * surfaceGravity)
}

/** Root-mean-square thermal speed of a molecule (m/s): sqrt(3kT/m). */
export function thermalSpeed(T: number, molecularMass: number): number {
  return Math.sqrt((3 * BOLTZMANN * T) / (molecularMass * AMU))
}

/**
 * Jeans escape: a gas lasts for the age of the Solar System only if the
 * escape speed is about six times its rms thermal speed (Jeans parameter
 * λ = v_esc² / (2 v_th²) ≳ 20–25 with v_th the most probable speed).
 */
export function retainsGas(escapeSpeed: number, T: number, molecularMass: number): boolean {
  return escapeSpeed >= 6 * thermalSpeed(T, molecularMass)
}

/** Haze optical depth at wavelength λ (nm) along a vertical path from the surface. */
export function hazeDepthAt(atm: AtmosphereParams, lambdaNm: number): number {
  return atm.hazeDepth * (lambdaNm / 550) ** -atm.hazeAngstrom
}

/**
 * Airmass towards altitude `alt` (rad): the path through the atmosphere,
 * relative to the vertical one, modelling it as a uniform spherical shell of
 * thickness H on a body of radius R. At the zenith it is 1; at the horizon
 * sqrt(2R/H + 1), within about 11 % of the exponential (Chapman) value
 * sqrt(πR/2H), which is fine for a haze glow and for extinction.
 */
export function airmass(alt: number, R: number, H: number): number {
  const x = R / H
  const mu = Math.sin(Math.max(alt, 0))
  return Math.sqrt((x * mu) ** 2 + 2 * x + 1) - x * mu
}
