import { Vector3 } from 'three'
import { getBody, muFromDensity, toBodyFixed, toInertial, type Body, type BodyParams } from './body'
import { sunDirection } from './astro/sun'
import { placeDerelict } from './derelict'
import { placeShaft } from './ice-shaft'
import { HOME_TERRAIN } from './home-terrain'
import { addPlayer, bodyOf, createWorld, worldTime, type Universe, type WorldState } from './world'

const radius = 1.1e6 // m

/**
 * The world the player is born on: an icy dwarf planet in the Kuiper belt,
 * a little smaller than Pluto (R = 1,188 km). Made up, not a real body, but
 * every number is the kind New Horizons measured at Pluto.
 *
 * - Bulk density 2,000 kg/m³ (rock and water ice, between Pluto's 1,854 and
 *   Triton's 2,061): surface gravity about 0.61 m/s², escape speed about
 *   1.16 km/s, low orbit at about 0.82 km/s. (At 1,900 kg/m³ the escape
 *   speed would fall just short of keeping the nitrogen, as Pluto's nearly
 *   does.)
 * - Orbit at about 35 AU (a year of about 205 Earth years), where sunlight
 *   is 1/1,200 of Earth's; a 9.5-hour day.
 * - A nitrogen atmosphere in vapour equilibrium with nitrogen ice at 40.5 K:
 *   about 10 Pa (ten times Pluto's), kept for billions of years because the
 *   escape speed is over six times the molecules' thermal speed (tested).
 *   A thin blue haze of organic aerosols, as over Pluto.
 * - Relief (home-terrain.ts): rolling hills, block mountains of water ice up to a few
 *   kilometres high, large craters (simple below 10 km, complex above), nitrogen
 *   ice in the basins, methane frost on the peaks, red-brown tholins in the
 *   equatorial belt.
 */
export const HOME_PARAMS: BodyParams = {
  id: 'home',
  radius,
  mu: muFromDensity(radius, 2000),
  terrain: HOME_TERRAIN,
  spin: { period: 9.5 * 3600, phase0: 0, poleRa: 132.99, poleDec: -6.16 },
  orbit: { a: 34.6, e: 0.09, i: 11.2, node: 112.4, peri: 41.0, M0: 32.0, epochJD: 2451545.0 },
  atmosphere: {
    temperature: 40.5,
    molecularMass: 28,
    hazeDepth: 0.02,
    hazeScaleHeight: 45000,
    hazeAngstrom: 2,
    hazeAsymmetry: 0.6,
  },
}

export const HOME = getBody(HOME_PARAMS)

/**
 * Where a new player wakes: on the morning side, at the latitude where the
 * Sun is overhead at noon this season (so the day is long), at the
 * longitude where the Sun stands `sunAltitude` degrees above the horizon at
 * world time t and is rising. A unit vector in the body-fixed frame.
 *
 * On a spherical body the Sun's altitude at latitude φ and hour angle Δ
 * from the subsolar point (latitude δ) is asin(sin φ sin δ + cos φ cos δ cos Δ);
 * with φ = δ, cos Δ = (sin a − sin²δ) / cos²δ.
 */
export function morningSite(body: Body, epochJD: number, t: number, sunAltitude: number): Vector3 {
  const sun = toBodyFixed(body, t, sunDirection(body, epochJD, t).direction)
  const sinD = sun.y
  const cos2 = 1 - sinD * sinD
  const cosH = Math.max(-1, Math.min(1, (Math.sin((sunAltitude * Math.PI) / 180) - sinD * sinD) / Math.max(cos2, 1e-9)))
  const H = Math.acos(cosH)
  // The body turns by +W about +Y; a site whose longitude lags the Sun's by H
  // turns towards it, i.e. has the Sun rising. Rotate the subsolar point back by H.
  const site = (h: number) => {
    const c = Math.cos(h), s = Math.sin(h)
    return new Vector3(c * sun.x - s * sun.z, sun.y, s * sun.x + c * sun.z)
  }
  // Pick the sign whose Sun climbs over the next few minutes.
  const climbs = (p: Vector3) => {
    const later = toBodyFixed(body, t + 600, sunDirection(body, epochJD, t + 600).direction)
    return later.dot(p) > sun.dot(p)
  }
  const a = site(H)
  return climbs(a) ? a : site(-H)
}

/**
 * A new world on the home planet with one player, who wakes in the morning
 * (morningSite) a walk of a few minutes from the abandoned telescope
 * (placeDerelict).
 */
export function newHomeWorld(playerId: string, universe?: Universe): WorldState {
  const world = createWorld([HOME_PARAMS], universe)
  const site = morningSite(HOME, world.universe.epochJD, worldTime(world), 30)
  addPlayer(world, playerId, HOME.id, [site.x, site.y, site.z])
  placeDerelict(world, HOME, site)
  return world
}

/**
 * A small world to try things out in, apart from the game's: you wake before
 * two blocks of ice with a chip in each (ice-shaft.ts), one straight down a
 * shaft, the other round a corner at its foot. No observatory.
 */
export function newTestWorld(playerId: string): WorldState {
  const world = createWorld([HOME_PARAMS])
  const site = morningSite(HOME, world.universe.epochJD, worldTime(world), 30)
  const north = new Vector3(0, 1, 0).addScaledVector(site, -site.y).normalize(), east = north.clone().cross(site)
  const at = (n: number, e: number) => site.clone().addScaledVector(north, n / HOME.radius).addScaledVector(east, e / HOME.radius)
  placeShaft(world, 'shaft', HOME, at(26, 0), north, false)
  placeShaft(world, 'corner', bodyOf(world, HOME.id), at(26, 54), north, true)
  const me = addPlayer(world, playerId, HOME.id, [site.x, site.y, site.z])
  const h = toInertial(bodyOf(world, HOME.id), worldTime(world), north)
  me.heading = [h.x, h.y, h.z]
  return world
}
