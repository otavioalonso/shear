import type { BoulderParams } from './boulders'
import { Vector3 } from 'three'
import { createNoise3D } from 'simplex-noise'
import { seedRandom } from './random'
import { createCraters, type CraterParams } from './craters'
import { createNoise } from './noise'
import { createRelief, type ReliefParams } from './relief'
import type { Vec3 } from './vec'

export interface TerrainParams {
  seed: string
  roughness: number   // m, amplitude of the first noise octave
  octaves: number
  lacunarity: number
  gain: number
  /** Frequency of the first octave on the unit sphere (wavelength about radius / f); 1 if absent. */
  baseFrequency?: number
  /** Ridged mountain ranges (water-ice bedrock on icy worlds), only where a large-scale mask allows. */
  mountains?: MountainParams
  /** Volatile ices and tholins (icy dwarf planets); without it the surface is uniform regolith. */
  ices?: IceParams
  /** Impact craters on top of the noise (craters.ts); none if absent. */
  craters?: CraterParams
  /** Noise without steps in it (noise.ts); absent on the first worlds, whose ground must stay where it was. */
  smooth?: true
  /** Block mountains, small craters and hummocks: the ground at the scale of a walk (relief.ts); none if absent. */
  relief?: ReliefParams
  /** Boulders lying about (boulders.ts); none if absent. */
  boulders?: BoulderParams
  /** Ground levelled for building on. */
  pads?: Pad[]
  /** Mean normal albedo of the weathered surface (Bond-like, 0..1); 0.2 if absent. */
  albedo?: number
}

/** A site graded flat: level at `height` (m above the mean radius) out to `flat` m from its middle, back to the natural ground by `blend` m. */
export interface Pad { at: Vec3, height: number, flat: number, blend: number }

export interface MountainParams {
  amplitude: number      // m, height of the first ridged octave
  baseFrequency: number  // on the unit sphere
  octaves: number
  gain: number
  /** Fraction of the surface where ranges rise (0..1). */
  coverage: number
}

/**
 * Where volatile ices lie on a cold dwarf planet with a nitrogen atmosphere
 * (as observed on Pluto by New Horizons):
 * - Nitrogen ice pools in low basins: its condensation temperature rises
 *   with pressure, so it is most stable at low elevation (Sputnik Planitia).
 * - Methane frost caps high peaks: methane is relatively more abundant in the
 *   upper atmosphere and condenses on summits (Bertrand et al. 2020).
 * - Tholins, the red-brown organic residue of UV-processed methane, cover
 *   ground where the ices have sublimated away, mostly in the warmer
 *   equatorial belt (Cthulhu).
 * - Fresh craters expose water-ice bedrock.
 */
export interface IceParams {
  /** Nitrogen ice below this height above the mean radius (m). */
  nitrogenBelow: number
  /** Methane frost above this height (m). */
  methaneAbove: number
  /** Half-width of the tholin-rich equatorial belt (deg of latitude). */
  tholinBelt: number
}

/** Fractions of each surface material (they sum to 1). */
export interface Composition {
  tholin: number
  nitrogen: number
  methane: number
  water: number
}

/** Normal albedos of the materials (New Horizons: N₂ and CH₄ ices 0.8–0.9, tholin-rich ground about 0.1). */
export const MATERIAL_ALBEDO: Composition = { tholin: 0.1, nitrogen: 0.85, methane: 0.9, water: 0.5 }

/** Normal albedo of a mixture: the area-weighted mean of its materials' (linear mixing). */
export function albedoOf(c: Composition): number {
  return c.tholin * MATERIAL_ALBEDO.tholin + c.nitrogen * MATERIAL_ALBEDO.nitrogen
    + c.methane * MATERIAL_ALBEDO.methane + c.water * MATERIAL_ALBEDO.water
}

export interface Terrain {
  radius: number
  /** Upper bound on surface radius − radius (for noise alone, also on how far below). */
  maxHeight: number
  /**
   * Surface radius along the direction (x, y, z), which need not be
   * normalised. With `resolution` (m), noise octaves finer than that are left
   * out: a mesh with that vertex spacing cannot show them, and sampling them
   * would only alias. Physics always uses the full surface (no resolution).
   */
  radiusAt(x: number, y: number, z: number, resolution?: number): number
  /** Surface point along the direction (x, y, z); `resolution` as for radiusAt. */
  surfacePoint(x: number, y: number, z: number, target?: Vector3, resolution?: number): Vector3
  /** Outward terrain normal below p, by finite differences over `step` metres. */
  normalAt(p: Vector3, target?: Vector3, step?: number): Vector3
  /** Normal albedo of the surface along a direction: weathered regolith, brighter where fresh. */
  albedoAt(x: number, y: number, z: number): number
  /** How fresh (unweathered) the surface is along a direction, 0..1: fresh material is brighter and less red. */
  freshnessAt(x: number, y: number, z: number): number
  /** How much a direction belongs to a massif of water-ice blocks (relief.ts), 0..1. */
  massifAt(x: number, y: number, z: number): number
  /**
   * What the surface is made of along a direction (with `ices`); null on a
   * plain regolith body. Pass the height above the mean radius if known, to
   * save sampling it again.
   */
  compositionAt(x: number, y: number, z: number, height?: number): Composition | null
}

/**
 * Analytic terrain for a roughly spherical body: the surface radius along any
 * direction is `radius + roughness * fbm(direction) + craters(direction)`.
 *
 * Everything that needs the ground (mesh building, player contact, trajectory
 * prediction) samples this one function, so they always agree.
 */
export function createTerrain(radius: number, params: TerrainParams): Terrain {
  const { seed, roughness, octaves, lacunarity, gain } = params
  const f0 = params.baseFrequency ?? 1
  const field = (name: string) => (params.smooth ? createNoise(name) : createNoise3D(seedRandom(name)))
  const noise3D = field(seed)
  const mtn = params.mountains
  const noiseRidge = field(`${seed}:ridges`)
  const noiseMask = field(`${seed}:ranges`)
  const noiseIce = field(`${seed}:ices`)

  const relief = params.relief ? createRelief(radius, seed, params.relief) : null
  const pads = (params.pads ?? []).map(p => ({ ...p, cos: Math.cos(p.blend / radius) }))
  const craters = params.craters ? createCraters(radius, seed, params.craters) : null
  // |fbm| <= sum of octave amplitudes; ridges add at most theirs; craters add at most their bounded rims.
  const ridgeMax = mtn ? (mtn.amplitude * (1 - mtn.gain ** mtn.octaves)) / (1 - mtn.gain) : 0
  const maxHeight = roughness * (1 - gain ** octaves) / (1 - gain) + ridgeMax + (craters?.maxRise ?? 0) + (relief?.maxRise ?? 0)
  const albedo = params.albedo ?? 0.2
  // A second, independent noise field for slow variations in composition.
  const noiseAlbedo = field(`${seed}:albedo`)

  // Noise varies on scales of about 1/frequency in unit-sphere coordinates,
  // i.e. radius/frequency metres; octaves finer than `resolution` are skipped.
  const octavesFor = (base: number, n: number, resolution: number) =>
    resolution > 0 ? Math.max(1, Math.min(n, Math.floor(Math.log2(radius / (base * resolution)) / Math.log2(lacunarity)) + 1)) : n

  function fbm(x: number, y: number, z: number, resolution: number): number {
    let value = 0
    let amplitude = 1
    let frequency = f0
    const n = octavesFor(f0, octaves, resolution)
    for (let i = 0; i < n; i++) {
      value += amplitude * noise3D(x * frequency, y * frequency, z * frequency)
      amplitude *= gain
      frequency *= lacunarity
    }
    return value
  }

  /**
   * Ridged multifractal (Musgrave): sharp crests from 1 − |noise|, each
   * octave weighted by the one before so ridges carry the fine detail and
   * valleys stay smooth. Ranges rise only where a large-scale mask allows.
   */
  function ridges(x: number, y: number, z: number, resolution: number): number {
    if (!mtn) return 0
    const m = (noiseMask(2 * x, 2 * y, 2 * z) + 1) / 2
    const lo = 1 - mtn.coverage
    const mask = m <= lo ? 0 : Math.min(1, (m - lo) / 0.25)
    if (mask === 0) return 0
    let value = 0, amplitude = mtn.amplitude, frequency = mtn.baseFrequency, weight = 1
    const n = resolution > 0 ? Math.max(1, Math.min(mtn.octaves, Math.floor(Math.log2(radius / (mtn.baseFrequency * resolution))) + 1)) : mtn.octaves
    for (let i = 0; i < n; i++) {
      let r = 1 - Math.abs(noiseRidge(x * frequency, y * frequency, z * frequency))
      r *= r * weight
      weight = Math.min(1, r * 2)
      value += r * amplitude
      amplitude *= mtn.gain
      frequency *= 2
    }
    return mask * mask * (3 - 2 * mask) * value
  }

  /** Height above the mean radius along a unit direction. */
  function heightAt(ux: number, uy: number, uz: number, resolution = 0): number {
    let h = roughness * fbm(ux, uy, uz, resolution) + ridges(ux, uy, uz, resolution) + (craters ? craters.height(ux, uy, uz) : 0)
      + (relief ? relief.height(ux, uy, uz, resolution) : 0)
    for (const p of pads) {
      const [px, py, pz] = p.at
      if (ux * px + uy * py + uz * pz < p.cos) continue
      const d = radius * Math.hypot(ux - px, uy - py, uz - pz)
      h += (p.height - h) * (1 - smooth(p.flat, p.blend, d))
    }
    return h
  }

  function radiusAt(x: number, y: number, z: number, resolution = 0): number {
    const len = Math.hypot(x, y, z)
    return radius + heightAt(x / len, y / len, z / len, resolution)
  }

  const smooth = (e0: number, e1: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)
  }

  function compositionAt(x: number, y: number, z: number, height?: number): Composition | null {
    const ices = params.ices
    if (!ices) return null
    const len = Math.hypot(x, y, z)
    const ux = x / len, uy = y / len, uz = z / len
    const h = height ?? heightAt(ux, uy, uz)
    // Patchiness: ice deposits wander by a few hundred metres of elevation.
    const jitter = 400 * noiseIce(5 * ux, 5 * uy, 5 * uz)
    const nitrogen = 1 - smooth(ices.nitrogenBelow - 300, ices.nitrogenBelow + 300, h + jitter)
    const methane = (1 - nitrogen) * smooth(ices.methaneAbove - 300, ices.methaneAbove + 300, h + jitter)
    const lat = Math.asin(Math.max(-1, Math.min(1, uy))) * 180 / Math.PI
    const water = (1 - nitrogen - methane) * Math.min(1, 1.5 * freshnessAt(ux, uy, uz))
    // The rest: tholin-rich ground, darkest in the equatorial belt; outside
    // it a thin seasonal frost lightens it (counted as methane).
    const rest = 1 - nitrogen - methane - water
    const belt = 1 - smooth(ices.tholinBelt * 0.7, ices.tholinBelt * 1.3, Math.abs(lat) + 15 * noiseIce(2 * ux + 7, 2 * uy, 2 * uz))
    const tholin = rest * (0.45 + 0.55 * belt)
    return { tholin, nitrogen, methane: methane + rest - tholin, water }
  }

  const massifAt = (x: number, y: number, z: number) => {
    if (!relief) return 0
    const len = Math.hypot(x, y, z)
    return relief.massif(x / len, y / len, z / len)
  }

  function freshnessAt(x: number, y: number, z: number): number {
    if (!craters) return 0
    const len = Math.hypot(x, y, z)
    return craters.freshness(x / len, y / len, z / len)
  }

  /**
   * Weathered regolith darkens over time (space weathering: solar wind and
   * micrometeorites); fresh crater material is up to about 40 % brighter
   * (as on Eros and Itokawa). Composition varies by about ±10 % on large
   * scales.
   */
  function albedoAt(x: number, y: number, z: number): number {
    const c = compositionAt(x, y, z)
    if (c) return albedoOf(c)
    const len = Math.hypot(x, y, z)
    const ux = x / len, uy = y / len, uz = z / len
    const patchy = 1 + 0.1 * noiseAlbedo(3 * ux, 3 * uy, 3 * uz)
    return albedo * patchy * (1 + 0.4 * freshnessAt(ux, uy, uz))
  }

  function surfacePoint(x: number, y: number, z: number, target = new Vector3(), resolution = 0): Vector3 {
    const r = radiusAt(x, y, z, resolution)
    return target.set(x, y, z).normalize().multiplyScalar(r)
  }

  const _t1 = new Vector3()
  const _t2 = new Vector3()
  const _p0 = new Vector3()
  const _p1 = new Vector3()
  const _p2 = new Vector3()
  const _up = new Vector3()

  function normalAt(p: Vector3, target = new Vector3(), step = 0.5): Vector3 {
    _up.copy(p).normalize()
    // Any tangent basis works; avoid the axis parallel to up.
    const nearPole = Math.abs(_up.y) >= 0.9
    _t1.set(nearPole ? 1 : 0, nearPole ? 0 : 1, 0).cross(_up).normalize()
    _t2.crossVectors(_up, _t1)
    const d = step / radius
    surfacePoint(_up.x, _up.y, _up.z, _p0)
    surfacePoint(_up.x + _t1.x * d, _up.y + _t1.y * d, _up.z + _t1.z * d, _p1)
    surfacePoint(_up.x + _t2.x * d, _up.y + _t2.y * d, _up.z + _t2.z * d, _p2)
    _p1.sub(_p0)
    _p2.sub(_p0)
    target.crossVectors(_p1, _p2).normalize()
    if (target.dot(_up) < 0) target.negate()
    return target
  }

  return { radius, maxHeight, radiusAt, surfacePoint, normalAt, albedoAt, freshnessAt, massifAt, compositionAt }
}
