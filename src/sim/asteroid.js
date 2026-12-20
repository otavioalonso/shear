import { createTerrain } from './terrain.js'

const radius = 1000

/**
 * The body the player is born on. Single source of truth for its size, terrain
 * and gravity.
 *
 * Gravity is still a constant-magnitude radial field (the value reproduces the
 * old Rapier setup: force 20 on a unit-density ball of radius 1). Swapping in
 * inverse-square gravity changes `gravityAt`, `predictTrajectory` and
 * `orbitalElements` together.
 */
export const ASTEROID = {
  radius,
  surfaceGravity: 20 / ((4 / 3) * Math.PI), // m/s², ≈ 4.77
  terrain: createTerrain({ radius, seed: 'seed', roughness: 8, octaves: 6 }),
}

/** Gravitational acceleration magnitude (constant for now, so independent of position). */
export function gravityAt(body) {
  return body.surfaceGravity
}
