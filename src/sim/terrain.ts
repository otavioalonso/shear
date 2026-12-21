import { Vector3 } from 'three'
import { createNoise3D } from 'simplex-noise'
import { seedRandom } from './random'
import { createCraters, type CraterParams } from './craters'

export interface TerrainParams {
  seed: string
  roughness: number   // m, amplitude of the first noise octave
  octaves: number
  lacunarity: number
  gain: number
  /** Impact craters on top of the noise (craters.ts); none if absent. */
  craters?: CraterParams
  /** Mean normal albedo of the weathered surface (Bond-like, 0..1); 0.2 if absent. */
  albedo?: number
}

export interface Terrain {
  radius: number
  /** Upper bound on surface radius − radius (for noise alone, also on how far below). */
  maxHeight: number
  /** Surface radius along the direction (x, y, z), which need not be normalised. */
  radiusAt(x: number, y: number, z: number): number
  /** Surface point along the direction (x, y, z). */
  surfacePoint(x: number, y: number, z: number, target?: Vector3): Vector3
  /** Outward terrain normal below p, by finite differences over `step` metres. */
  normalAt(p: Vector3, target?: Vector3, step?: number): Vector3
  /** Normal albedo of the surface along a direction: weathered regolith, brighter where fresh. */
  albedoAt(x: number, y: number, z: number): number
  /** How fresh (unweathered) the surface is along a direction, 0..1: fresh material is brighter and less red. */
  freshnessAt(x: number, y: number, z: number): number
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
  const noise3D = createNoise3D(seedRandom(seed))

  const craters = params.craters ? createCraters(radius, seed, params.craters) : null
  // |fbm| <= sum of octave amplitudes; craters add at most their bounded rims.
  const maxHeight = roughness * (1 - gain ** octaves) / (1 - gain) + (craters?.maxRise ?? 0)
  const albedo = params.albedo ?? 0.2
  // A second, independent noise field for slow variations in composition.
  const noiseAlbedo = createNoise3D(seedRandom(`${seed}:albedo`))

  function fbm(x: number, y: number, z: number): number {
    let value = 0
    let amplitude = 1
    let frequency = 1
    for (let i = 0; i < octaves; i++) {
      value += amplitude * noise3D(x * frequency, y * frequency, z * frequency)
      amplitude *= gain
      frequency *= lacunarity
    }
    return value
  }

  function radiusAt(x: number, y: number, z: number): number {
    const len = Math.hypot(x, y, z)
    const ux = x / len, uy = y / len, uz = z / len
    return radius + roughness * fbm(ux, uy, uz) + (craters ? craters.height(ux, uy, uz) : 0)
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
    const len = Math.hypot(x, y, z)
    const ux = x / len, uy = y / len, uz = z / len
    const patchy = 1 + 0.1 * noiseAlbedo(3 * ux, 3 * uy, 3 * uz)
    return albedo * patchy * (1 + 0.4 * freshnessAt(ux, uy, uz))
  }

  function surfacePoint(x: number, y: number, z: number, target = new Vector3()): Vector3 {
    const r = radiusAt(x, y, z)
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

  return { radius, maxHeight, radiusAt, surfacePoint, normalAt, albedoAt, freshnessAt }
}
