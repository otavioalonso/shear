import { getBody, type BodyParams } from './body'

const radius = 1000
const surfaceGravity = 20 / ((4 / 3) * Math.PI) // m/s², ≈ 4.77

/**
 * The body the player is born on.
 *
 * Gravity is inverse-square. Its strength keeps the surface gravity of the
 * earlier prototype (≈ 4.77 m/s²); a real rock of this size and a density of
 * 2 g/cm³ would have about 5.6e-4 m/s² (see muFromDensity). The body size is
 * an open design decision (docs/game-design.md).
 */
export const ASTEROID_PARAMS: BodyParams = {
  id: 'asteroid',
  radius,
  mu: surfaceGravity * radius * radius,
  terrain: { seed: 'seed', roughness: 8, octaves: 6, lacunarity: 2, gain: 0.5 },
}

export const ASTEROID = getBody(ASTEROID_PARAMS)
