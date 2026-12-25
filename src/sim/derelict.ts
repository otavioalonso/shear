import { Vector3 } from 'three'
import type { Body } from './body'
import { buildObservatory } from './observatory'
import { seedRandom } from './random'
import { NOBODY, type Structure, type WorldState } from './world'

/**
 * The abandoned observatory the player finds instead of being handed a
 * telescope: a 4-metre telescope in its dome (observatory.ts), left on high
 * ground long ago with its breaker off and its slit open to the sky. Its
 * great mirror is past use for now, its coating dulled by dust and frost;
 * what still works is the finder, a small wide-field camera on the side of
 * the tube, once its lens is cleaned and its slipped focuser set. Its
 * distress beacon is still calling.
 * Where it is and what state it is in follow from the universe's seed, so
 * everyone on a server finds the same one.
 */
export const DERELICT_ID = 'derelict'
/** The instrument on it that still works: the finder camera (src/content/instruments). */
export const DERELICT_INSTRUMENT = 'starter-camera'

/** How far from the given spot it lies, m: a walk of a few minutes. */
const DISTANCE = [1200, 2000] as const
/** Observatories go on the highest ground around: less horizon, steadier air. */
const SEARCH_RADIUS = 400 // m
const SEARCH_STEP = 50    // m

/**
 * Place the derelict on `body`, 1.2–2 km from the body-fixed direction
 * `near` (the player's first sight of the world), at the highest point
 * within 400 m of a seeded spot. Adds it to the world and returns it.
 */
export function placeDerelict(world: WorldState, body: Body, near: Vector3): Structure {
  const rng = seedRandom(`${world.universe.seed}:derelict`)
  const up = near.clone().normalize()
  const pole = Math.abs(up.y) < 0.99 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
  const east = pole.clone().cross(up).normalize()
  const north = up.clone().cross(east)
  // A direction `a` metres north and `b` east of `from`, along the surface (small angles).
  const offset = (from: Vector3, a: number, b: number) =>
    from.clone().addScaledVector(north, a / body.radius).addScaledVector(east, b / body.radius).normalize()

  const bearing = 2 * Math.PI * rng()
  const dist = DISTANCE[0] + (DISTANCE[1] - DISTANCE[0]) * rng()
  const centre = offset(up, dist * Math.cos(bearing), dist * Math.sin(bearing))
  let best = centre, bestR = -Infinity
  const n = Math.round(SEARCH_RADIUS / SEARCH_STEP)
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      if (i * i + j * j > n * n) continue
      const d = offset(centre, i * SEARCH_STEP, j * SEARCH_STEP)
      const r = body.terrain.radiusAt(d.x, d.y, d.z)
      if (r > bestR) { bestR = r; best = d }
    }
  }
  const site = body.terrain.surfacePoint(best.x, best.y, best.z)

  // Years of dust and frost cover 30–60 % of the lens; the focuser has
  // slipped 40–80 µm from best focus (stars about half again as large).
  const dust = 0.3 + 0.3 * rng()
  const bestFocus = 11.5 + rng()
  const slip = (rng() < 0.5 ? -1 : 1) * (0.04 + 0.04 * rng())
  const structure: Structure = {
    id: DERELICT_ID, kind: 'telescope', owner: NOBODY, bodyId: body.id,
    site: [site.x, site.y, site.z], instrumentId: DERELICT_INSTRUMENT,
    condition: {
      dust: +dust.toFixed(3),
      // Readings to the micrometre, as a digital focuser shows them.
      focuser: +(bestFocus + slip).toFixed(3),
      bestFocus,
    },
  }
  // The observatory round it, the door facing the way the player comes.
  structure.building = buildObservatory(body, site, up.clone().multiplyScalar(body.radius))
  world.structures[structure.id] = structure
  return structure
}

// --- The beacon ----------------------------------------------------------------

/**
 * A distress beacon like the COSPAS-SARSAT ones: 5 W at 406.025 MHz, still
 * running on its radioisotope source.
 */
export const BEACON = { frequency: 406.025e6, power: 5, height: 14 } // Hz, W, m above the site (on the catwalk)
const C = 299792458 // m/s

export interface BeaconSignal {
  /** Received power, dBm, into an isotropic antenna. */
  dbm: number
  /** Extra loss from terrain in the way, dB (0 in clear line of sight). */
  terrainLoss: number
  /** Distance, m (the receiver shows only power and bearing). */
  distance: number
}

/**
 * The knife-edge diffraction loss J(v) in dB (ITU-R P.526-15, eq. 31), for
 * the Fresnel-Kirchhoff parameter v; 0 for v ≤ −0.78. J(0) = 6 dB: a ridge
 * just touching the line of sight halves the field.
 */
export function knifeEdgeLoss(v: number): number {
  if (v <= -0.78) return 0
  return 6.9 + 20 * Math.log10(Math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1)
}

/**
 * The beacon's power at a receiver, both positions body-fixed (m from the
 * body's centre). Free-space loss by the Friis equation,
 * P_r = P_t (λ / 4πd)² for isotropic antennas, and diffraction over the
 * worst obstruction along the path as a single knife edge, with
 * v = h √(2 (d₁ + d₂) / (λ d₁ d₂)) for terrain h metres above the straight
 * line at distances d₁, d₂ from the ends.
 * Left out: the antennas' gains (a few dB), several ridges in a row (each
 * adds loss: real signals behind several hills are weaker), and the
 * atmosphere (no effect at 406 MHz).
 */
export function beaconSignal(body: Body, transmitter: Vector3, receiver: Vector3, samples = 64): BeaconSignal {
  const lambda = C / BEACON.frequency
  const tx = transmitter.clone().addScaledVector(transmitter.clone().normalize(), BEACON.height)
  const d = tx.distanceTo(receiver)
  const fspl = 20 * Math.log10((4 * Math.PI * Math.max(d, lambda)) / lambda)
  let vMax = -Infinity
  const p = new Vector3()
  for (let k = 1; k < samples; k++) {
    const f = k / samples
    p.lerpVectors(tx, receiver, f)
    const h = body.terrain.radiusAt(p.x, p.y, p.z) - p.length()
    const d1 = f * d, d2 = (1 - f) * d
    vMax = Math.max(vMax, h * Math.sqrt((2 * d) / (lambda * d1 * d2)))
  }
  const terrainLoss = d > 0 ? knifeEdgeLoss(vMax) : 0
  const dbm = 10 * Math.log10(BEACON.power * 1000) - fspl - terrainLoss
  return { dbm, terrainLoss, distance: d }
}
