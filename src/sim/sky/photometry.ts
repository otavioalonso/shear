import { GALAXY_COLOURS, SDSS_BANDS, STAR_COLOURS } from './colours.data'

/**
 * Photometry: magnitudes to photons, and the colours of stars and galaxies.
 *
 * A filter is described by its effective wavelength, width and the photon
 * flux of a magnitude-0 source. Johnson V (Vega system): 551 nm, 88 nm wide,
 * 3.63e-11 W m⁻² nm⁻¹ at V = 0, i.e. about 1.0e8 photons s⁻¹ m⁻² nm⁻¹.
 * g, r, i, z are the SDSS's, in AB magnitudes: magnitude 0 is 3631 Jy at
 * every wavelength (Oke & Gunn 1983).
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

/**
 * Photons s⁻¹ m⁻² nm⁻¹ of an AB magnitude 0 source at λ (nm):
 * f_ν / (h λ), with f_ν = 3631 Jy = 3.631e-23 W m⁻² Hz⁻¹.
 */
export const abPhotons = (lambdaNm: number) => 3.631e-23 / (H * lambdaNm)

const sdss = (name: keyof typeof SDSS_BANDS): Filter => {
  const { lambdaEff, width } = SDSS_BANDS[name]
  return { name, lambdaEff, width, zeroPoint: abPhotons(lambdaEff) }
}
/** The survey filters, blue to near-infrared. */
export const BANDS = ['g', 'r', 'i', 'z'] as const
export type Band = typeof BANDS[number]
export const FILTERS: Record<Band | 'V', Filter> = {
  g: sdss('g'), r: sdss('r'), i: sdss('i'), z: sdss('z'), V: FILTER_V,
}

/** Linear interpolation in a table of rising xs, held flat beyond its ends. */
function lookUp(xs: readonly number[], ys: readonly number[], x: number): number {
  let k = 1
  while (k < xs.length - 1 && xs[k] < x) k++
  const f = Math.max(0, Math.min(1, (x - xs[k - 1]) / (xs[k] - xs[k - 1])))
  return ys[k - 1] + f * (ys[k] - ys[k - 1])
}

const isBand = (name: string): name is Band => name in SDSS_BANDS

/**
 * A star's magnitude in a filter minus its V, from its B − V: the colours of
 * real dwarf stars' spectra (colours.data.ts). Left out: giants redder than
 * B − V = 1.4 are up to a magnitude bluer in r − i than dwarfs of the same
 * B − V; dust (which moves a star almost along the same line); and a
 * pulsating star's change of colour.
 */
export function starColour(bv: number, filter: string): number {
  if (filter === 'V') return 0
  if (!isBand(filter)) throw new Error(`no star colours for filter ${filter}`)
  return lookUp(STAR_COLOURS.bv, STAR_COLOURS[filter], bv)
}
/** The most a star can be brighter in this filter than in V, magnitudes. */
export const reddest = (filter: string) => (isBand(filter) ? Math.max(0, -Math.min(...STAR_COLOURS[filter])) : 0)

/** Galaxy types run from 0 (elliptical) to this (a starburst). */
export const GALAXY_TYPES = GALAXY_COLOURS.types.length

/**
 * A galaxy's magnitude in a filter minus its i, by type (0 elliptical, 1 Sbc,
 * 2 Scd, 3 irregular, 4 and 5 starbursts; in between, a mixture) and
 * redshift: measured spectra, stretched by 1 + z (colours.data.ts).
 */
export function galaxyColour(type: number, z: number, filter: string): number {
  if (filter === 'i') return 0
  const table = GALAXY_COLOURS[filter as 'g' | 'r' | 'z' | 'V'] as number[][] | undefined
  if (!table) throw new Error(`no galaxy colours for filter ${filter}`)
  const t = Math.max(0, Math.min(table.length - 1.000001, type)), k = Math.floor(t)
  const n = table[0].length
  const x = Math.max(0, Math.min(n - 1.000001, z / GALAXY_COLOURS.dz)), j = Math.floor(x), f = x - j
  const at = (row: number[]) => row[j] + f * (row[j + 1] - row[j])
  return at(table[k]) + (t - k) * (at(table[k + 1]) - at(table[k]))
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
