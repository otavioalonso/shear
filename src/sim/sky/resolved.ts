import { Vector3 } from 'three'
import { ARCSEC, DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'
import { contentHash } from '../hash'
import { gaussian, poisson, seedRandom } from '../random'
import { fromStandard, tangentPlane, toStandard } from './projection'
import type { SkyStar } from './model'

/**
 * Galaxies near enough to come apart into stars. The place, size and
 * brightness are the real galaxy's; its stars are simulated, but for its
 * Cepheids, which are the real ones (sky/variables.ts).
 *
 * Stars are laid out as an exponential disc, and their numbers follow one
 * power law, N(<M) ∝ 10^(s M), from the brightest supergiant down to
 * M_V = +3, near the main-sequence turnoff of an old population, scaled so
 * that all of them together shine as brightly as the galaxy does. What a
 * frame is too shallow to hold as stars is drawn as smooth light.
 *
 * Left out: that young stars gather in clumps and old ones spread wider,
 * the red-giant tip (a step in the counts at M_V ≈ −2.5), nebulae.
 */
export interface ResolvedGalaxy {
  name: string
  ra: number            // deg, centre
  dec: number           // deg
  /** Exponential scale length along the major axis, arcsec. */
  scale: number
  /** Minor over major axis. */
  axisRatio: number
  /** Position angle of the major axis, deg, east of north. */
  positionAngle: number
  /** Central surface brightness, V mag per arcsec². */
  centralV: number
  /** Distance modulus its simulated stars are placed at. */
  modulus: number
}

/**
 * IC 1613, a dwarf irregular of the Local Group, thin with dust and seen
 * nearly face on: easy ground for finding Cepheids. Shape and brightness: Bernard et al. 2007 (AJ 134, 1124):
 * scale length 2.9′, axis ratio 0.85, position angle 80°, 22.7 V mag per
 * arcsec² at the centre. Distance modulus of the simulated stars: 24.2
 * (Udalski et al. 2001, Acta Astron. 51, 221).
 */
export const IC1613: ResolvedGalaxy = {
  name: 'IC 1613', ra: 16.1992, dec: 2.1178, scale: 174, axisRatio: 0.85, positionAngle: 80, centralV: 22.7, modulus: 24.2,
}

export const RESOLVED: readonly ResolvedGalaxy[] = [IC1613]

/** d log N / dM_V of the brightest stars of nearby irregulars: 0.67 ± 0.03, much the same from galaxy to galaxy (Freedman 1985, ApJ 299, 74). */
const SLOPE = 0.67
const BRIGHTEST = -8.5 // M_V
const FAINTEST = 3     // M_V
/** Beyond this many scale lengths there is no galaxy (0.7 % of its light is out there). */
const EDGE = 7

/** Total V: ∫ of the exponential disc, 2π h² q Σ₀. */
export const totalV = (g: ResolvedGalaxy) => g.centralV - 2.5 * Math.log10(2 * Math.PI * g.scale ** 2 * g.axisRatio)

// ∫ 10^(sM) 10^(−0.4 M) dM between two magnitudes, up to the factor that `starsPerMag` fixes.
const lightBetween = (a: number, b: number) => {
  const k = (SLOPE - 0.4) * Math.LN10
  return b <= a ? 0 : (Math.exp(k * b) - Math.exp(k * a)) / k
}

/** The constant n of dN/dM = n · 10^(s M) that gives the galaxy's total light. */
const starsPerMag = (g: ResolvedGalaxy) => 10 ** (-0.4 * (totalV(g) - g.modulus)) / lightBetween(BRIGHTEST, FAINTEST)

/** How many stars the galaxy has brighter than V. */
export function starsBrighterThan(g: ResolvedGalaxy, v: number): number {
  const m = Math.min(v - g.modulus, FAINTEST)
  const k = SLOPE * Math.LN10
  return m <= BRIGHTEST ? 0 : starsPerMag(g) * (Math.exp(k * m) - Math.exp(k * BRIGHTEST)) / k
}

/** The share of the galaxy's light in stars fainter than V. */
export const lightFainterThan = (g: ResolvedGalaxy, v: number) =>
  lightBetween(Math.max(BRIGHTEST, Math.min(FAINTEST, v - g.modulus)), FAINTEST) / lightBetween(BRIGHTEST, FAINTEST)

/** Surface brightness relative to the centre, exp(−r/h), at an offset (arcsec) east and north of the centre. */
export function profile(g: ResolvedGalaxy, east: number, north: number): number {
  const c = Math.cos(g.positionAngle * DEG), s = Math.sin(g.positionAngle * DEG)
  const major = east * s + north * c, minor = (east * c - north * s) / g.axisRatio
  const r = Math.hypot(major, minor) / g.scale
  return r > EDGE ? 0 : Math.exp(-r)
}

const cache = new Map<string, { unit: Vector3, star: SkyStar }[]>()

/** Every star of the galaxy brighter than `depth`, bright to faint: the same for one universe whatever is asked for. */
function starsOf(seed: string, g: ResolvedGalaxy, depth: number) {
  const key = `${seed}|${g.name}|${depth}`
  let list = cache.get(key)
  if (list) return list
  const rng = seedRandom(contentHash({ seed, galaxy: g.name, v: 1 }))
  const n = poisson(rng, starsBrighterThan(g, depth))
  const tp = tangentPlane(g.ra, g.dec)
  const lo = 10 ** (SLOPE * BRIGHTEST), hi = 10 ** (SLOPE * Math.min(FAINTEST, depth - g.modulus))
  const c = Math.cos(g.positionAngle * DEG), s = Math.sin(g.positionAngle * DEG)
  list = []
  for (let i = 0; i < n; i++) {
    const vmag = g.modulus + Math.log10(lo + rng() * (hi - lo)) / SLOPE
    // Radius of an exponential disc: r e^(−r) dr is the sum of two exponential deviates.
    let r = Infinity
    while (r > EDGE) r = -Math.log(Math.max(1e-300, rng() * rng()))
    const a = 2 * Math.PI * rng()
    const major = r * g.scale * Math.cos(a), minor = r * g.scale * g.axisRatio * Math.sin(a)
    const unit = fromStandard(tp, (major * s + minor * c) * ARCSEC, (major * c - minor * s) * ARCSEC, new Vector3())
    // Two branches: hot young stars and cool giants.
    const bv = rng() < 0.4 ? 0.1 * gaussian(rng) : 1.2 + 0.2 * gaussian(rng)
    list.push({
      unit,
      star: { id: `${g.name}:${i}`, ra: Math.atan2(unit.y, unit.x), dec: Math.asin(unit.z), vmag, bv, pmra: 0, pmdec: 0, parallax: 0, source: 'simulated' },
    })
  }
  list.sort((p, q) => p.star.vmag - q.star.vmag)
  cache.set(key, list)
  return list
}

/** The resolved galaxies that reach into a cone (centre as a unit vector, radius in rad). */
export const resolvedNear = (centre: Vector3, radius: number) =>
  RESOLVED.filter(g => centre.angleTo(radecToVector(g.ra * DEG, g.dec * DEG)) < radius + EDGE * g.scale * ARCSEC)

/** Their stars in it, brighter than `magLimit` (at most `depth`, the generator's own limit). */
export function resolvedStars(seed: string, centre: Vector3, radius: number, magLimit: number, depth: number): SkyStar[] {
  const out: SkyStar[] = []
  const cosR = Math.cos(radius)
  for (const g of resolvedNear(centre, radius)) {
    for (const { unit, star } of starsOf(seed, g, depth)) {
      if (star.vmag >= magLimit) break
      if (unit.dot(centre) >= cosR) out.push(star)
    }
  }
  return out
}

/** East and north offset (arcsec) of an ICRS direction from the galaxy's centre; null on the far side of the sky. */
export function offsetFrom(g: ResolvedGalaxy, dir: Vector3): [number, number] | null {
  const st = toStandard(tangentPlane(g.ra, g.dec), dir)
  return st && [st[0] / ARCSEC, st[1] / ARCSEC]
}
