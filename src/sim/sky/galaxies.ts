import { Vector3 } from 'three'
import { contentHash } from '../hash'
import { gaussian, poisson, seedRandom } from '../random'
import { cellsInCone, type DeepCell } from './cells'
import { galaxyColour } from './photometry'

/**
 * Simulated galaxies: how many there are, how far, how large and what
 * shape, each drawn from a published distribution. Deterministic: the same
 * universe has the same galaxies, cell by cell.
 *
 * What is left out: clustering (positions are random; real galaxies gather
 * in groups and along filaments; rich clusters, and how gravity distorts
 * what lies behind them, are added in lensing.ts), spiral arms and lumps
 * (smooth bulge and disc).
 */

/** Faintest simulated galaxy, i (AB). */
export const GALAXY_DEPTH = 25.5
/** Brightest: rarer ones are the real, named galaxies, to come from a catalog. */
const GALAXY_BRIGHT = 15

const ARCMIN2 = (Math.PI / 180 / 60) ** 2 // sr

/**
 * Galaxies per arcmin² brighter than i (AB).
 * i > 21: N = 46 × 10^{0.31 (i − 25)} (LSST Science Book 2009, eq. 3.7,
 * from CFHTLS counts). Brighter, counts rise more steeply (near Euclidean,
 * 0.6): a line from there to the SDSS main sample's 92 per deg² at r = 17.77
 * (Strauss et al. 2002), which is i ≈ 17.4 for its typical r − i = 0.4.
 */
export function galaxiesBrighterThan(i: number): number {
  return i > KNEE ? 46 * 10 ** (0.31 * (i - 25)) : N_KNEE * 10 ** (BRIGHT_SLOPE * (i - KNEE))
}
const KNEE = 21
const N_KNEE = 46 * 10 ** (0.31 * (KNEE - 25))
const BRIGHT_SLOPE = Math.log10(N_KNEE / (92 / 3600)) / (KNEE - 17.4)

function magnitudeAt(n: number): number {
  return n > N_KNEE ? 25 + Math.log10(n / 46) / 0.31 : KNEE + Math.log10(n / N_KNEE) / BRIGHT_SLOPE
}

export interface SkyGalaxy {
  id: string
  ra: number      // rad, ICRS
  dec: number     // rad
  /** Total magnitudes: i (AB), and V (Vega) as the V filter sees it. */
  imag: number
  vmag: number
  redshift: number
  /** Spectral type, 0 (elliptical) to 5 (starburst): see galaxyColour in photometry.ts. */
  type: number
  /** Exponential disc: scale length along its major axis, arcsec. */
  discScale: number
  /** Share of the light in the bulge (de Vaucouleurs profile), 0..1. */
  bulge: number
  /** Bulge's half-light radius along its major axis, arcsec. */
  bulgeRadius: number
  /** Ellipticity (a − b)/(a + b) as (e1, e2): e1 = |e| cos 2φ, e2 = |e| sin 2φ, φ the position angle east of north. */
  e1: number
  e2: number
}

/**
 * The mixture of types, from the Hubble Deep Field (Benítez 2000, ApJ 536,
 * 571, table 1): at i = 20 half of all galaxies are spirals and 15 %
 * irregular; the share of spirals falls as exp(−0.45 (i − 20)) and that of
 * ellipticals, 35 % there, as exp(−0.147 (i − 20)). This is the chance that a
 * galaxy which is not all bulge is a spiral. Brighter than 20, as at 20.
 */
export function spiralShare(imag: number): number {
  const m = Math.max(0, imag - 20)
  return (0.5 * Math.exp(-0.45 * m)) / (1 - 0.35 * Math.exp(-0.147 * m))
}

/**
 * Ellipticities, Miller et al. 2013 (MNRAS 429, 2858, appendix B), fitted to
 * SDSS discs and to bulge-dominated galaxies: densities in |e|, largest
 * values for rejection sampling worked out on a grid.
 */
const DISC_E = { max: 0.804, e0: 0.0256, a: 0.2539 }
export const discEllipticity = (e: number) => (e >= DISC_E.max ? 0
  : (e * (1 - Math.exp((e - DISC_E.max) / DISC_E.a))) / ((1 + e) * Math.sqrt(e * e + DISC_E.e0 ** 2)))
export const bulgeEllipticity = (e: number) => (e >= DISC_E.max ? 0 : e * Math.exp(-2.368 * e - 6.691 * e * e))
const peakOf = (f: (e: number) => number) => {
  let m = 0
  for (let e = 0; e < 1; e += 0.002) m = Math.max(m, f(e))
  return 1.01 * m
}
const PEAK_DISC = peakOf(discEllipticity), PEAK_BULGE = peakOf(bulgeEllipticity)

/** A galaxy's total magnitude in a filter. */
export const galaxyMagnitude = (g: SkyGalaxy, filter: string) =>
  (filter === 'V' ? g.vmag : g.imag + galaxyColour(g.type, g.redshift, filter))

/** What a galaxy of this brightness looks like: its type, bulge, sizes and shape. `early`: all bulge. */
export function morphology(rng: () => number, imag: number, early: boolean): Pick<SkyGalaxy, 'type' | 'discScale' | 'bulge' | 'bulgeRadius' | 'e1' | 'e2'> {
  // In a galaxy that is not all bulge, the bulge holds a normal(0, 0.1)
  // share, cut to 0..1 (Miller et al. 2013).
  let bulge = 1
  if (!early) do { bulge = 0.1 * gaussian(rng) } while (bulge < 0)
  // Sizes: median disc scale length ln r_d = −1.145 − 0.269 (i − 23), and
  // p(r) ∝ r exp(−(r/a)^{4/3}) about it (same paper, from HST imaging).
  // With t = (r/a)^{4/3}, t follows a gamma distribution of shape 3/2 (half
  // a unit normal squared, plus an exponential), whose median is 1.183: so
  // a = r_d / 1.183^{3/4} makes r_d the median.
  const median = Math.exp(-1.145 - 0.269 * (imag - 23))
  const g = gaussian(rng)
  const discScale = median * ((0.5 * g * g - Math.log(1 - rng())) / 1.183) ** 0.75
  const [f, peak] = early ? [bulgeEllipticity, PEAK_BULGE] as const : [discEllipticity, PEAK_DISC] as const
  let e = 0
  do { e = DISC_E.max * rng() } while (rng() * peak > f(e))
  const twoPhi = 2 * Math.PI * rng()
  // Spectrum: each class spread evenly over the types nearest its own.
  const t = rng()
  const spiral = rng() < spiralShare(imag)
  const type = early ? 0.5 * t : spiral ? 0.5 + 2 * t : 2.5 + 2.5 * t
  return {
    type, discScale, bulge,
    // Bulges are smaller than the discs they sit in: half-light radius 0.6 of the disc's scale length (same paper).
    bulgeRadius: early ? discScale : 0.6 * discScale,
    e1: e * Math.cos(twoPhi), e2: e * Math.sin(twoPhi),
  }
}

const cache = new Map<string, SkyGalaxy[]>()
const CACHE_LIMIT = 200

/** All simulated galaxies of a cell. */
export function galaxiesInCell(seed: string, cell: DeepCell): SkyGalaxy[] {
  const cacheKey = `${seed}|${cell.key}`
  const hit = cache.get(cacheKey)
  if (hit) return hit
  const rng = seedRandom(contentHash({ seed, galaxies: cell.key, v: 2 }))
  const n0 = galaxiesBrighterThan(GALAXY_BRIGHT), n1 = galaxiesBrighterThan(GALAXY_DEPTH)
  const count = poisson(rng, ((n1 - n0) * cell.solidAngle) / ARCMIN2)
  const out: SkyGalaxy[] = []
  for (let k = 0; k < count; k++) {
    const u = cell.place(rng)
    const imag = magnitudeAt(n0 + rng() * (n1 - n0))
    // Redshift: p(z) ∝ z² exp(−z/z₀), z₀ = 0.0417 i − 0.744 (LSST Science
    // Book, eq. 3.8), i.e. the sum of three exponentials. The fit is for
    // i > 20; brighter, z₀ is kept at 0.035, which gives the SDSS main
    // sample's mean redshift of 0.1.
    const z0 = Math.max(0.035, 0.0417 * imag - 0.744)
    const redshift = -z0 * Math.log((1 - rng()) * (1 - rng()) * (1 - rng()))
    // One in ten is all bulge (Miller et al. 2013).
    const early = rng() < 0.1
    const looks = morphology(rng, imag, early)
    out.push({
      id: `gal:${cell.key}:${k}`, ra: Math.atan2(u.y, u.x), dec: Math.asin(u.z),
      imag, vmag: imag + galaxyColour(looks.type, redshift, 'V'), redshift, ...looks,
    })
  }
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  cache.set(cacheKey, out)
  return out
}

/** Simulated galaxies within `radius` (rad) of the ICRS unit vector `centre`, brighter than magLimit in the filter. */
export function galaxiesInCone(seed: string, centre: Vector3, radius: number, magLimit: number, filter = 'V'): SkyGalaxy[] {
  const out: SkyGalaxy[] = []
  const cosR = Math.cos(radius)
  for (const cell of cellsInCone(centre, radius)) {
    for (const g of galaxiesInCell(seed, cell)) {
      const c = Math.cos(g.dec)
      if (galaxyMagnitude(g, filter) < magLimit && c * Math.cos(g.ra) * centre.x + c * Math.sin(g.ra) * centre.y + Math.sin(g.dec) * centre.z >= cosR) out.push(g)
    }
  }
  return out
}
