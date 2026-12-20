import { Vector3 } from 'three'
import { createTerrain } from './terrain.js'

const radius = 1000
const surfaceGravity = 20 / ((4 / 3) * Math.PI) // m/s², ≈ 4.77

/**
 * The body the player is born on. Single source of truth for its size,
 * terrain and gravity.
 *
 * Gravity is inverse-square, mu = G M. The value keeps the surface gravity
 * of the earlier prototype (≈ 4.77 m/s²); a real rock of this size and a
 * density of 2 g/cm³ would have about 5.6e-4 m/s² (see bodyFromDensity).
 */
export const ASTEROID = {
  radius,
  mu: surfaceGravity * radius * radius,
  terrain: createTerrain({ radius, seed: 'seed', roughness: 8, octaves: 6 }),
}

export const G = 6.674e-11 // m³ kg⁻¹ s⁻²

/** mu for a uniform sphere of the given radius (m) and density (kg/m³). */
export function muFromDensity(radiusM, density) {
  return G * density * (4 / 3) * Math.PI * radiusM ** 3
}

/** Gravitational acceleration vector at pos (point-mass field). */
export function gravityAccel(body, pos, target = new Vector3()) {
  const r2 = pos.lengthSq()
  return target.copy(pos).multiplyScalar(-body.mu / (r2 * Math.sqrt(r2)))
}

/** Surface gravity (m/s²) at the mean radius. */
export function surfaceGravityOf(body) {
  return body.mu / (body.radius * body.radius)
}
