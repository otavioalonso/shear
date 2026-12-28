import { Vector3 } from 'three'
import { DEG } from '../astro/constants'
import { contentHash } from '../hash'
import { gaussian, poisson, seedRandom } from '../random'
import { cellsInCone } from './cells'
import { galacticLatitude } from './galactic'

/**
 * Simulated faint stars, standing in for real catalogs (Gaia) below the
 * shipped catalog's limit. Deterministic: the same universe seed gives the
 * same stars, cell by cell, whatever is asked for and in whatever order.
 *
 * Counts follow approximate all-sky cumulative star counts N(<V) per square
 * degree (Allen's Astrophysical Quantities), scaled with galactic latitude
 * (about ten times denser in the plane than at the poles).
 *
 * Below V = 15 (`deepStarsInCone`), what a large telescope sees: the same
 * idea in much smaller cells (sky/cells.ts).
 */

/**
 * log10 of the all-sky average N(<V) per deg², at V = 8, 10, ..., 26. To 18,
 * Allen. Beyond, the counts flatten as we look out through the Galaxy:
 * they are drawn to pass through Gaia DR3's 1.81 × 10⁹ sources over the sky
 * (log N = 4.64) at its limit, G ≈ 21 (V ≈ 21.7), and carried on with a
 * shrinking slope, an extrapolation good to perhaps a factor of 2 at V = 25.
 */
const LOG_COUNTS = [0.0, 0.89, 1.75, 2.53, 3.2, 3.78, 4.28, 4.68, 4.98, 5.2]
const V0 = 8
const DV = 2

export const SYNTHETIC_BRIGHT = 8   // stars brighter than this come from the real catalog
export const SYNTHETIC_DEPTH = 15   // faintest star of the coarse generator
export const DEEP_DEPTH = 25        // faintest simulated star

/** All-sky average number of stars per deg² brighter than V. */
export function countsBrighterThan(v: number): number {
  const x = Math.max(0, Math.min(LOG_COUNTS.length - 1.000001, (v - V0) / DV))
  const i = Math.floor(x)
  return Math.pow(10, LOG_COUNTS[i] + (x - i) * (LOG_COUNTS[i + 1] - LOG_COUNTS[i]))
}

function inverseCounts(n: number): number {
  const l = Math.log10(n)
  for (let i = 0; i < LOG_COUNTS.length - 1; i++) {
    if (l <= LOG_COUNTS[i + 1]) return V0 + DV * (i + (l - LOG_COUNTS[i]) / (LOG_COUNTS[i + 1] - LOG_COUNTS[i]))
  }
  return V0 + DV * (LOG_COUNTS.length - 1)
}

const B0 = 10 * DEG
const MEAN_G = 1 + 9 * (B0 / (1 + B0 * B0))
/** Star density relative to the all-sky average at galactic latitude b (rad). */
export function latitudeFactor(b: number): number {
  return (1 + 9 * Math.exp(-Math.abs(b) / B0)) / MEAN_G
}

// --- Cells: a gnomonic cube with N × N cells per face -----------------------

const N = 48
const FACES: [Vector3, Vector3, Vector3][] = [
  [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)],
  [new Vector3(-1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, 1, 0)],
  [new Vector3(0, 1, 0), new Vector3(0, 0, 1), new Vector3(1, 0, 0)],
  [new Vector3(0, -1, 0), new Vector3(1, 0, 0), new Vector3(0, 0, 1)],
  [new Vector3(0, 0, 1), new Vector3(1, 0, 0), new Vector3(0, 1, 0)],
  [new Vector3(0, 0, -1), new Vector3(0, 1, 0), new Vector3(1, 0, 0)],
]

interface Cell {
  key: string
  face: number
  a0: number; a1: number; b0: number; b1: number
  centre: Vector3
  radius: number    // rad, from the centre to the farthest corner
  solidAngle: number // sr
}

const cornerA = (x: number, y: number) => Math.atan((x * y) / Math.sqrt(1 + x * x + y * y))

function dirOf(face: number, a: number, b: number, target = new Vector3()): Vector3 {
  const [c, u, v] = FACES[face]
  return target.copy(c).addScaledVector(u, a).addScaledVector(v, b).normalize()
}

const CELLS: Cell[] = []
for (let f = 0; f < 6; f++) {
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const a0 = -1 + (2 * i) / N, a1 = -1 + (2 * (i + 1)) / N
      const b0 = -1 + (2 * j) / N, b1 = -1 + (2 * (j + 1)) / N
      const centre = dirOf(f, (a0 + a1) / 2, (b0 + b1) / 2)
      let radius = 0
      for (const [a, b] of [[a0, b0], [a0, b1], [a1, b0], [a1, b1]]) {
        radius = Math.max(radius, Math.acos(Math.min(1, centre.dot(dirOf(f, a, b)))))
      }
      const solidAngle = cornerA(a1, b1) - cornerA(a0, b1) - cornerA(a1, b0) + cornerA(a0, b0)
      CELLS.push({ key: `${f}.${i}.${j}`, face: f, a0, a1, b0, b1, centre, radius, solidAngle })
    }
  }
}

export interface SimStar {
  unit: Vector3   // ICRS unit vector (J2000)
  vmag: number
  bv: number
  pmra: number
  pmdec: number
  parallax: number
  id: string
}

const SR_TO_DEG2 = (180 / Math.PI) ** 2
const cache = new Map<string, SimStar[]>()
const CACHE_LIMIT = 400

function cellStars(seed: string, cell: Cell): SimStar[] {
  const cacheKey = `${seed}|${cell.key}`
  const hit = cache.get(cacheKey)
  if (hit) return hit
  const rng = seedRandom(contentHash({ seed, cell: cell.key, v: 1 }))
  const nBright = countsBrighterThan(SYNTHETIC_BRIGHT)
  const nDeep = countsBrighterThan(SYNTHETIC_DEPTH)
  const density = latitudeFactor(galacticLatitude(cell.centre))
  const count = poisson(rng, density * (nDeep - nBright) * cell.solidAngle * SR_TO_DEG2)
  const stars: SimStar[] = []
  // Uniform in solid angle: sample the face uniformly, accept by the
  // gnomonic area element (1 + a² + b²)^(-3/2).
  // The area element peaks at the cell point nearest the face centre.
  const aMin = Math.max(cell.a0, Math.min(0, cell.a1))
  const bMin = Math.max(cell.b0, Math.min(0, cell.b1))
  const maxW = Math.pow(1 + aMin * aMin + bMin * bMin, -1.5)
  while (stars.length < count) {
    const a = cell.a0 + (cell.a1 - cell.a0) * rng()
    const b = cell.b0 + (cell.b1 - cell.b0) * rng()
    if (rng() * maxW > Math.pow(1 + a * a + b * b, -1.5)) continue
    const n = stars.length
    stars.push({
      unit: dirOf(cell.face, a, b),
      vmag: inverseCounts(nBright + rng() * (nDeep - nBright)),
      bv: Math.max(-0.3, Math.min(2.0, 0.9 + 0.35 * gaussian(rng))),
      pmra: 5 * gaussian(rng),
      pmdec: 5 * gaussian(rng),
      parallax: Math.abs(0.5 + 0.5 * gaussian(rng)),
      id: `sim:${cell.key}:${n}`,
    })
  }
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  cache.set(cacheKey, stars)
  return stars
}

/** Simulated stars within `radius` (rad) of the ICRS unit vector `centre`, brighter than magLimit. */
export function syntheticStarsInCone(seed: string, centre: Vector3, radius: number, magLimit: number): SimStar[] {
  const out: SimStar[] = []
  if (magLimit <= SYNTHETIC_BRIGHT) return out
  const cosR = Math.cos(radius)
  for (const cell of CELLS) {
    if (Math.acos(Math.min(1, cell.centre.dot(centre))) > radius + cell.radius) continue
    for (const s of cellStars(seed, cell)) {
      if (s.vmag < magLimit && s.unit.dot(centre) >= cosR) out.push(s)
    }
  }
  return out
}

/**
 * Star density at galactic latitude b relative to the all-sky average, for
 * stars fainter than V = 15: more strongly gathered to the plane, 50 times
 * the pole's density there. The pole then has 2,000 per deg² to V = 20,
 * as star counts give (Bahcall & Soneira 1980).
 */
export function deepLatitudeFactor(b: number): number {
  return (1 + 49 * Math.exp(-Math.abs(b) / B0)) / MEAN_DEEP
}
const MEAN_DEEP = 1 + 49 * (B0 / (1 + B0 * B0))

const deepCache = new Map<string, SimStar[]>()

/** Simulated stars of 15 < V < min(magLimit, 25) within `radius` (rad, a degree or so at most) of `centre`. */
export function deepStarsInCone(seed: string, centre: Vector3, radius: number, magLimit: number): SimStar[] {
  const out: SimStar[] = []
  if (magLimit <= SYNTHETIC_DEPTH) return out
  const cosR = Math.cos(radius)
  const n0 = countsBrighterThan(SYNTHETIC_DEPTH), n1 = countsBrighterThan(DEEP_DEPTH)
  for (const cell of cellsInCone(centre, radius)) {
    const key = `${seed}|${cell.key}`
    let stars = deepCache.get(key)
    if (!stars) {
      const rng = seedRandom(contentHash({ seed, deep: cell.key, v: 1 }))
      const count = poisson(rng, deepLatitudeFactor(galacticLatitude(cell.centre)) * (n1 - n0) * cell.solidAngle * SR_TO_DEG2)
      stars = Array.from({ length: count }, (_, k) => ({
        unit: cell.place(rng),
        vmag: inverseCounts(n0 + rng() * (n1 - n0)),
        // Faint field stars are mostly red dwarfs a kiloparsec or more away.
        bv: Math.max(-0.3, Math.min(2.0, 1.2 + 0.35 * gaussian(rng))),
        pmra: 4 * gaussian(rng),
        pmdec: 4 * gaussian(rng),
        parallax: Math.abs(0.4 + 0.4 * gaussian(rng)),
        id: `deep:${cell.key}:${k}`,
      }))
      if (deepCache.size >= CACHE_LIMIT) deepCache.delete(deepCache.keys().next().value!)
      deepCache.set(key, stars)
    }
    for (const s of stars) if (s.vmag < magLimit && s.unit.dot(centre) >= cosR) out.push(s)
  }
  return out
}

/** Total solid angle of the cells (sanity check: 4π). */
export function totalCellSolidAngle(): number {
  return CELLS.reduce((sum, c) => sum + c.solidAngle, 0)
}
