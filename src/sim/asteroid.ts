import { getBody, type BodyParams } from './body'
import type { Universe } from './world'

const radius = 1000
const surfaceGravity = 20 / ((4 / 3) * Math.PI) // m/s², ≈ 4.77

/**
 * The body the player is born on.
 *
 * Gravity is inverse-square. Its strength keeps the surface gravity of the
 * earlier prototype (≈ 4.77 m/s²); a real rock of this size and a density of
 * 2 g/cm³ would have about 5.6e-4 m/s² (see muFromDensity). The body size is
 * an open design decision (docs/game-design.md).
 *
 * Spin and orbit are typical of a main-belt asteroid: a 4-hour sidereal day,
 * and an orbit at 2.65 AU (a year of about 4.3 Earth years). The values are
 * made up, not those of a real asteroid.
 */
export const ASTEROID_PARAMS: BodyParams = {
  id: 'asteroid',
  radius,
  mu: surfaceGravity * radius * radius,
  terrain: {
    seed: 'seed', roughness: 8, octaves: 6, lacunarity: 2, gain: 0.5,
    // Craters from 3 m to an eighth of the body's diameter, in equilibrium
    // at about 4 % of geometric saturation (Gault 1970), like old small bodies.
    craters: { density: 0.04, minDiameter: 3, maxDiameter: 250 },
    // An S-type asteroid's normal albedo (Eros, Itokawa: about 0.25).
    albedo: 0.22,
  },
  spin: { period: 4 * 3600, phase0: 0, poleRa: 112.5, poleDec: 38.2 },
  orbit: { a: 2.65, e: 0.12, i: 9.3, node: 80.3, peri: 72.5, M0: 140, epochJD: 2451545.0 },
}

export const ASTEROID = getBody(ASTEROID_PARAMS)

/** A new universe: its seed, and the Julian date of world time 0 (2026-01-01 00:00). */
export const UNIVERSE_DEFAULTS: Universe = { seed: 'shear-universe-1', epochJD: 2461041.5 }
