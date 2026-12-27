import { createNoise } from './noise'
import { seedRandom } from './random'

/**
 * The ground at the scale of a walk: what a mesh of kilometres misses and a
 * visitor sees. Three things, each a pure function of the direction:
 *
 * - Massifs: ranges of tilted, broken water-ice blocks two or three
 *   kilometres high that stand straight out of the plains, like Pluto's
 *   Norgay and al-Idrisi Montes (Moore et al. 2016). At 0.6 m/s² water ice as
 *   cold as 40 K, as strong as rock, holds such slopes easily.
 * - Small craters, metres to a kilometre and a half across: the same law
 *   and shapes as the large ones (craters.ts), but far too many to list, so
 *   they are scattered in cells that each hold at most one per size band.
 * - Hummocks: the uneven regolith between them, tens of metres down to
 *   decimetres, with r.m.s. slopes of some 4° along a line. The textures of
 *   the ground add to that (scene/groundTextures.ts, which compares the sum
 *   with the Moon).
 */
export interface ReliefParams {
  massifs?: MassifParams
  craters?: { density: number, minDiameter: number, maxDiameter: number }
  hummocks?: HummockParams
}
export interface MassifParams {
  /** Seed of its own, so that ranges can be laid out without moving anything else. */
  seed: string
  amplitude: number      // m, height of the first ridged octave
  wavelength: number     // m, of that octave
  octaves: number
  gain: number
  /** Size of the regions that hold ranges, m (wavelength of the mask), and the fraction of the ground they cover. */
  region: number
  coverage: number
}
export interface HummockParams { amplitude: number, wavelength: number, octaves: number, gain: number }

export interface Relief {
  /** Height added along a unit direction, m; features finer than `resolution` (m) are left out. */
  height(x: number, y: number, z: number, resolution: number): number
  /** How much a direction belongs to a massif: 0 on the plains, 1 well inside. */
  massif(x: number, y: number, z: number): number
  maxRise: number
}

const smoothstep = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

const DEPTH_RATIO = 0.2, RIM_RATIO = 0.04, REACH = 2, CREST = 0.2
/** Depth profile of a simple crater (craters.ts) at r rim radii: bowl, raised rim, ejecta to two radii. */
export function craterProfile(r: number, depth: number, rim: number): number {
  if (r >= REACH) return 0
  const bowl = (depth + rim) * r * r - depth
  if (r <= 1 - CREST) return bowl
  const e = (rim * (Math.max(r, 0.5) ** -3 - REACH ** -3)) / (1 - REACH ** -3)
  if (r >= 1 + CREST) return e
  const w = smoothstep((r - (1 - CREST)) / (2 * CREST))
  return (1 - w) * bowl + w * e
}

/** A well mixed 32-bit hash of integers (murmur3's finaliser), for scattering things in cells. */
export function hashCell(seed: number, a: number, b: number, c: number, d: number): number {
  let h = Math.imul(seed ^ a, 0xcc9e2d51)
  h = Math.imul(h ^ (h >>> 15) ^ b, 0x1b873593)
  h = Math.imul(h ^ (h >>> 13) ^ c, 0xe6546b64)
  h = Math.imul(h ^ (h >>> 16) ^ d, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/**
 * A flat chart of the sphere: the cube face a direction is on, and the two
 * angles u, v (rad, −π/4 to π/4) of its gnomonic coordinates; equal steps of
 * them are nearly equal steps on the ground. Distances near a point follow
 * from the chart's metric there (E, F, G per rad²), so what is scattered in
 * the chart comes out round and evenly spread.
 */
export interface Chart { face: number, u: number, v: number, E: number, F: number, G: number }
export function chartAt(x: number, y: number, z: number, out: Chart): Chart {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z)
  let a: number, b: number
  if (ax >= ay && ax >= az) { out.face = x > 0 ? 0 : 1; a = y / ax; b = z / ax }
  else if (ay >= az) { out.face = y > 0 ? 2 : 3; a = z / ay; b = x / ay }
  else { out.face = z > 0 ? 4 : 5; a = x / az; b = y / az }
  out.u = Math.atan(a); out.v = Math.atan(b)
  // p = (1, a, b) / √w, w = 1 + a² + b², a = tan u, b = tan v: its derivatives, dotted.
  const p = 1 + a * a, q = 1 + b * b, w = p + b * b
  out.E = (p * p * q) / (w * w)
  out.G = (q * q * p) / (w * w)
  out.F = (-a * b * p * q) / (w * w)
  return out
}
/** The unit direction of a chart point. */
export function chartDirection(face: number, u: number, v: number, out: { x: number, y: number, z: number }): void {
  const a = Math.tan(u), b = Math.tan(v), k = 1 / Math.sqrt(1 + a * a + b * b)
  const s = face % 2 ? -k : k
  if (face < 2) { out.x = s; out.y = a * k; out.z = b * k }
  else if (face < 4) { out.x = b * k; out.y = s; out.z = a * k }
  else { out.x = a * k; out.y = b * k; out.z = s }
}

const seedNumber = (s: string) => Math.floor(seedRandom(s)() * 4294967296) | 0

/** Half the height of the aprons of debris at the foot of the massifs, m. */
const APRON = 120

export function createRelief(radius: number, seed: string, p: ReliefParams): Relief {
  const m = p.massifs, hum = p.hummocks, cr = p.craters
  const noiseMassif = createNoise(`${m?.seed ?? seed}:massif`)
  const noiseRegion = createNoise(`${m?.seed ?? seed}:region`)
  const noiseHummock = createNoise(`${seed}:hummock`)

  function massif(x: number, y: number, z: number): number {
    if (!m) return 0
    const f = radius / m.region
    const v = (noiseRegion(x * f, y * f, z * f) + 1) / 2, lo = 1 - m.coverage
    return smoothstep((v - lo) / 0.12)
  }

  /** Broken blocks: ridges (as terrain.ts's), their finer octaves fading in the valleys. */
  function massifHeight(x: number, y: number, z: number, resolution: number): number {
    const mask = massif(x, y, z)
    if (mask === 0) return 0
    let value = 0, amplitude = m!.amplitude, f = radius / m!.wavelength, weight = 1
    for (let i = 0; i < m!.octaves; i++) {
      if (resolution > 0 && radius / f < 2 * resolution && i) break
      let r = 1 - Math.abs(noiseMassif(x * f, y * f, z * f))
      r *= r * weight
      weight = Math.min(1, r * 2)
      value += r * amplitude
      amplitude *= m!.gain
      f *= 2.03
    }
    // The region's edge buries the blocks rather than shrinking them: outliers stand alone in front of the range.
    // What has fallen from them lies in an apron at their feet, rising ever more steeply over 2 APRON m up to the cliff.
    const v = value - 1.6 * m!.amplitude * (1 - mask)
    return (v >= APRON ? v : v <= -APRON ? 0 : (v + APRON) ** 2 / (4 * APRON)) * smoothstep(4 * mask)
  }

  // Size bands of a factor two. A band's cells are wide enough that a crater's ejecta never reaches past the
  // next cell: within half a cell of any point lie at most the four cells round its nearest corner.
  const bands: { D: number, cell: number, n: number, chance: number }[] = []
  if (cr) {
    for (let D = cr.minDiameter, k = 0; D < cr.maxDiameter; D *= 2, k++) {
      // The largest reach is 2D m (two rim radii of a crater 2D across), in a chart stretched at most √2.
      const n = Math.floor((Math.PI / 2) * radius / (4 * D * Math.SQRT2)), cell = (Math.PI / 2) / n
      // N(>D) − N(>2D) per area, times the cell's area (the chart's cells cover 2π/3 of (π/2)² R² on average).
      const area = ((4 * Math.PI) / 6) * radius * radius / (n * n)
      bands.push({ D, cell, n, chance: Math.min(1, cr.density * 0.75 / (D * D) * area) })
    }
  }
  const seedC = seedNumber(`${seed}:small-craters`)
  const chart: Chart = { face: 0, u: 0, v: 0, E: 1, F: 0, G: 1 }

  function craterHeight(x: number, y: number, z: number, resolution: number): number {
    chartAt(x, y, z, chart)
    const { face, u, v, E, F, G } = chart
    let h = 0
    for (let k = bands.length - 1; k >= 0; k--) {
      const band = bands[k]
      if (band.D < 2.5 * resolution) break
      const U = (u + Math.PI / 4) / band.cell, V = (v + Math.PI / 4) / band.cell
      // Cells do not match across the edges of a cube face: craters die away over the last cell.
      const edge = Math.min(U, V, band.n - U, band.n - V)
      if (edge <= 0.5) continue
      const fade = edge < 1.5 ? smoothstep(edge - 0.5) : 1
      const i0 = Math.round(U) - 1, j0 = Math.round(V) - 1
      for (let i = i0; i < i0 + 2; i++) {
        for (let j = j0; j < j0 + 2; j++) {
          const id = hashCell(seedC, face * 64 + k, i, j, 0)
          if (id / 4294967296 >= band.chance) continue
          const h1 = hashCell(seedC, face * 64 + k, i, j, 1), h2 = hashCell(seedC, face * 64 + k, i, j, 2)
          const du = (i + (h1 & 0xffff) / 65536 - U) * band.cell, dv = (j + (h1 >>> 16) / 65536 - V) * band.cell
          const d2 = (E * du * du + 2 * F * du * dv + G * dv * dv) * radius * radius
          // D from N(>D) ∝ D⁻² within the band.
          const t = (h2 & 0xffff) / 65536
          const D = band.D / Math.sqrt(1 - 0.75 * t), R = D / 2
          if (d2 >= REACH * REACH * R * R) continue
          // Softened by age: diffusion fills a small crater sooner (time ∝ D²); a fresh few stay sharp.
          const w = (h2 >>> 16) / 65536
          const fresh = 0.12 + 0.88 * w ** (2 * Math.max(1, (8 / D) ** 2))
          h += fade * craterProfile(Math.sqrt(d2) / R, DEPTH_RATIO * D * fresh, RIM_RATIO * D * fresh)
        }
      }
    }
    return h
  }

  function hummockHeight(x: number, y: number, z: number, resolution: number): number {
    let value = 0, amplitude = hum!.amplitude, f = radius / hum!.wavelength
    for (let i = 0; i < hum!.octaves; i++) {
      if (radius / f < 2 * resolution) break
      value += amplitude * noiseHummock(x * f, y * f, z * f)
      amplitude *= hum!.gain
      f *= 2.07
    }
    return value
  }

  const maxRise = (m ? (m.amplitude * (1 - m.gain ** m.octaves)) / (1 - m.gain) + APRON : 0)
    + (hum ? (hum.amplitude * (1 - hum.gain ** hum.octaves)) / (1 - hum.gain) : 0)
    // Of four neighbours in every band at most their rims stack.
    + bands.reduce((s, b) => s + 4 * RIM_RATIO * 2 * b.D, 0)

  return {
    massif, maxRise,
    height: (x, y, z, resolution) =>
      massifHeight(x, y, z, resolution) + (cr ? craterHeight(x, y, z, resolution) : 0) + (hum ? hummockHeight(x, y, z, resolution) : 0),
  }
}
