import { Vector3 } from 'three'
import { createNoise3D } from 'simplex-noise'
import { seedRandom } from './random'

export interface TerrainParams {
  seed: string
  roughness: number   // m, amplitude of the first noise octave
  octaves: number
  lacunarity: number
  gain: number
}

export interface Terrain {
  radius: number
  /** Upper bound on |surface radius - radius|. */
  maxHeight: number
  /** Surface radius along the direction (x, y, z), which need not be normalised. */
  radiusAt(x: number, y: number, z: number): number
  /** Surface point along the direction (x, y, z). */
  surfacePoint(x: number, y: number, z: number, target?: Vector3): Vector3
  /** Outward terrain normal below p, by finite differences over `step` metres. */
  normalAt(p: Vector3, target?: Vector3, step?: number): Vector3
}

/**
 * Analytic terrain for a roughly spherical body: the surface radius along any
 * direction is `radius + roughness * fbm(direction)`.
 *
 * Everything that needs the ground (mesh building, player contact, trajectory
 * prediction) samples this one function, so they always agree.
 */
export function createTerrain(radius: number, params: TerrainParams): Terrain {
  const { seed, roughness, octaves, lacunarity, gain } = params
  const noise3D = createNoise3D(seedRandom(seed))

  // |fbm| <= sum of octave amplitudes, so this bounds the terrain height.
  const maxHeight = roughness * (1 - gain ** octaves) / (1 - gain)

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
    return radius + roughness * fbm(x / len, y / len, z / len)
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

  return { radius, maxHeight, radiusAt, surfacePoint, normalAt }
}
