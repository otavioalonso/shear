/**
 * Photometry: magnitudes to photons, and star colours.
 *
 * A filter is described by its effective wavelength, width and the photon
 * flux of a magnitude-0 source (Vega system). Johnson V: 551 nm, 88 nm wide,
 * 3.63e-11 W m⁻² nm⁻¹ at V = 0, i.e. about 1.0e8 photons s⁻¹ m⁻² nm⁻¹.
 */

export interface Filter {
  name: string
  lambdaEff: number   // nm
  width: number       // nm
  /** Photons s⁻¹ m⁻² nm⁻¹ from a magnitude-0 star. */
  zeroPoint: number
}

const H = 6.62607015e-34
const C = 2.99792458e8
const KB = 1.380649e-23

/** Photons s⁻¹ m⁻² nm⁻¹ for a flux density in W m⁻² nm⁻¹ at wavelength λ (nm). */
export function photonsPerEnergy(fluxDensity: number, lambdaNm: number): number {
  return fluxDensity * (lambdaNm * 1e-9) / (H * C)
}

export const FILTER_V: Filter = {
  name: 'V',
  lambdaEff: 551,
  width: 88,
  zeroPoint: photonsPerEnergy(3.63e-11, 551),
}

/** Photons per second per m² of collecting area in the filter, from a star of magnitude m. */
export function photonRate(m: number, filter: Filter): number {
  return filter.zeroPoint * filter.width * Math.pow(10, -0.4 * m)
}

/** The magnitude giving `rate` photons s⁻¹ m⁻² in the filter. */
export function magnitudeOfRate(rate: number, filter: Filter): number {
  return -2.5 * Math.log10(rate / (filter.zeroPoint * filter.width))
}

/** Effective temperature (K) from B−V (Ballesteros 2012). */
export function bvToTemperature(bv: number): number {
  const x = Math.max(-0.4, Math.min(2.0, bv))
  return 4600 * (1 / (0.92 * x + 1.7) + 1 / (0.92 * x + 0.62))
}

/** Planck spectral radiance B_λ(T), W sr⁻¹ m⁻³. */
export function planck(lambdaNm: number, T: number): number {
  const l = lambdaNm * 1e-9
  return (2 * H * C * C) / (l ** 5 * (Math.exp((H * C) / (l * KB * T)) - 1))
}

// CIE 1931 colour matching functions, multi-lobe Gaussian fit (Wyman, Sloan &
// Shirley 2013).
function g(x: number, mu: number, s1: number, s2: number): number {
  const t = (x - mu) / (x < mu ? s1 : s2)
  return Math.exp(-0.5 * t * t)
}
function cieX(l: number) { return 1.056 * g(l, 599.8, 37.9, 31.0) + 0.362 * g(l, 442.0, 16.0, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2) }
function cieY(l: number) { return 0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1) }
function cieZ(l: number) { return 1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8) }

/**
 * Linear sRGB chromaticity of a blackbody at temperature T, scaled so its
 * largest component is 1 (brightness is handled separately).
 */
export function blackbodyRgb(T: number): [number, number, number] {
  let X = 0, Y = 0, Z = 0
  for (let l = 380; l <= 780; l += 5) {
    const b = planck(l, T)
    X += b * cieX(l)
    Y += b * cieY(l)
    Z += b * cieZ(l)
  }
  // XYZ → linear sRGB (D65)
  const r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z
  const gr = -0.9689 * X + 1.8758 * Y + 0.0415 * Z
  const b = 0.0557 * X - 0.2040 * Y + 1.0570 * Z
  const m = Math.max(r, gr, b)
  return [Math.max(0, r / m), Math.max(0, gr / m), Math.max(0, b / m)]
}
