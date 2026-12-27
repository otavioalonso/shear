import { Vector3 } from 'three'
import type { Body } from './body'
import { OBSERVATORY, SMALL_DOME, buildObservatory, buildSmallDome, floorOf, outerRadius, toFixed, toLocal } from './observatory'
import { seedRandom } from './random'
import type { Pad } from './terrain'
import { NOBODY, bodyOf, type Structure, type WorldState } from './world'

/**
 * The abandoned observatory the player finds instead of being handed a
 * telescope: a 4-metre telescope in its dome (observatory.ts), left on high
 * ground long ago with its breaker off and its slit open to the sky. Dust
 * and frost lie on its great mirror and the focuser of its camera has
 * slipped, but it all still works. Its distress beacon is still calling.
 * Where it is and what state it is in follow from the universe's seed, so
 * everyone on a server finds the same one.
 */
export const DERELICT_ID = 'derelict'
/** Its camera, at the prime focus (src/content/instruments). */
export const DERELICT_INSTRUMENT = 'prime-focus'
/** The camera that came for it and was never fitted: still in its crate on the observing floor. */
export const MOSAIC_INSTRUMENT = 'mosaic'
export const DERELICT_CAMERAS = [DERELICT_INSTRUMENT, MOSAIC_INSTRUMENT]
/** Knowledge it takes to use it: having calibrated the simple camera by hand. */
export const MOSAIC_REQUIRES = ['calibrated-imaging']

/** How far from the given spot it lies, m: a walk of a few minutes. */
const DISTANCE = [1200, 2000] as const
/** Observatories go on the highest ground around: less horizon, steadier air. */
const SEARCH_RADIUS = 400 // m
const SEARCH_STEP = 50    // m

/** Level the ground at `site` for a building of radius `r`: flat a few steps beyond its wall, back to the natural ground 25 m on. */
export function gradeSite(world: WorldState, bodyId: string, site: Vector3, r: number): Body {
  const params = world.bodies[bodyId], up = site.clone().normalize()
  const pad: Pad = { at: [up.x, up.y, up.z], height: +(site.length() - params.radius).toFixed(3), flat: r + 6, blend: r + 31 }
  world.bodies[bodyId] = { ...params, terrain: { ...params.terrain, pads: [...(params.terrain.pads ?? []), pad] } }
  return bodyOf(world, bodyId)
}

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
  let best = up, bestR = -Infinity
  const n = Math.round(SEARCH_RADIUS / SEARCH_STEP)
  // Nobody builds on a glacier: if the spot turns out to be one, try the other directions in turn.
  const onIce = () => bestR - body.radius < body.terrain.iceLevelAt(best.x, best.y, best.z) + 5
  for (let turn = 0; turn < 8 && (turn === 0 || onIce()); turn++) {
    const b = bearing + (turn * Math.PI) / 4, centre = offset(up, dist * Math.cos(b), dist * Math.sin(b))
    for (let i = -n; i <= n; i++) {
      for (let j = -n; j <= n; j++) {
        if (i * i + j * j > n * n) continue
        const d = offset(centre, i * SEARCH_STEP, j * SEARCH_STEP)
        const r = body.terrain.radiusAt(d.x, d.y, d.z)
        if (r > bestR) { bestR = r; best = d }
      }
    }
  }
  const site = body.terrain.surfacePoint(best.x, best.y, best.z)

  // Years of dust and frost cover 30–60 % of the mirror; the focuser has
  // slipped 0.25–0.5 mm from best focus (stars 1.4 to 2.2 times as large).
  const dust = 0.3 + 0.3 * rng()
  const bestFocus = 11.5 + rng()
  const slip = (rng() < 0.5 ? -1 : 1) * (0.25 + 0.25 * rng())
  const structure: Structure = {
    id: DERELICT_ID, kind: 'telescope', owner: NOBODY, bodyId: body.id,
    site: [site.x, site.y, site.z], instrumentId: DERELICT_INSTRUMENT, cameras: [...DERELICT_CAMERAS],
    condition: {
      dust: +dust.toFixed(3),
      // Readings to the micrometre, as a digital focuser shows them.
      focuser: +(bestFocus + slip).toFixed(3),
      bestFocus,
    },
  }
  // The observatory round it, the door facing the way the player comes.
  structure.building = buildObservatory(gradeSite(world, body.id, site, OBSERVATORY.outer), site, up.clone().multiplyScalar(body.radius))
  world.structures[structure.id] = structure
  placeSmallDome(world)
  return structure
}

/** The small dome beside it, and its camera. */
export const SMALL_DOME_ID = 'small-dome'
export const SMALL_DOME_INSTRUMENT = 'cassegrain-09'
/** What an observer must have shown they can do before its door opens to them: First Light. */
export const SMALL_DOME_REQUIRES = ['calibrated-imaging']
/** m between the middles of the two domes: a minute's walk, and clear of the big one's sky (it hides what is below 25°). */
const SMALL_DOME_DISTANCE = 62

/**
 * The 0.9-metre telescope in its own small dome beside the abandoned
 * observatory, like those that stand by the 4-metres at Kitt Peak and Cerro
 * Tololo, on the most level ground at that distance, its door towards the
 * big one's. It was shut up properly: its mirror is clean and its focuser
 * where it should be. Returns null if there is no observatory (or it is there already).
 */
export function placeSmallDome(world: WorldState): Structure | null {
  const big = world.structures[DERELICT_ID]
  if (!big?.building || world.structures[SMALL_DOME_ID]) return null
  const body = bodyOf(world, big.bodyId)
  const rng = seedRandom(`${world.universe.seed}:small-dome`)
  const floor = floorOf(big.building)
  const point = (x: number, z: number) => {
    const p = toFixed(big.building!, [x, 0, z])
    return body.terrain.surfacePoint(p.x, p.y, p.z)
  }
  const height = (x: number, z: number) => toLocal(big.building!, point(x, z)).y
  // To either side and behind, not in front of the big one's door. Level, and not much below it.
  let best = { cost: Infinity, x: 0, z: 0 }
  for (let deg = 60; deg <= 300; deg += 10) {
    const x = SMALL_DOME_DISTANCE * Math.sin((deg * Math.PI) / 180), z = SMALL_DOME_DISTANCE * Math.cos((deg * Math.PI) / 180)
    const around = [0, 1, 2, 3, 4, 5].map(k => height(x + 5 * Math.sin(k * Math.PI / 3), z + 5 * Math.cos(k * Math.PI / 3)))
    const cost = Math.max(...around) - Math.min(...around) + 0.1 * Math.abs(floor - height(x, z))
    if (cost < best.cost) best = { cost, x, z }
  }
  const site = point(best.x, best.z)
  const bestFocus = 11.5 + rng()
  const s: Structure = {
    id: SMALL_DOME_ID, kind: 'telescope', owner: NOBODY, bodyId: big.bodyId,
    site: [site.x, site.y, site.z], instrumentId: SMALL_DOME_INSTRUMENT, requires: [...SMALL_DOME_REQUIRES],
    condition: { dust: 0, focuser: +bestFocus.toFixed(3), bestFocus },
    building: buildSmallDome(gradeSite(world, big.bodyId, site, SMALL_DOME.outer), site, toFixed(big.building, [0, 0, outerRadius(big.building) + 25])),
  }
  world.structures[s.id] = s
  return s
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
