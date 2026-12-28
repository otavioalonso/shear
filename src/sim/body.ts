import { Matrix3, Vector3 } from 'three'
import { createTerrain, type Terrain, type TerrainParams } from './terrain'
import { DEG } from './astro/constants'
import { icrsToGameMatrix } from './astro/frames'
import type { HelioOrbit } from './astro/heliocentric'
import type { AtmosphereParams } from './atmosphere'

/**
 * A body as plain data: what is stored in the world state and sent over the
 * network.
 *
 * Frames: physics and the scene use the body's *inertial* frame (centred on
 * the body, +Y along its spin pole, see astro/frames.ts). The body turns
 * about +Y within it; terrain, longitudes and structures live in the
 * *body-fixed* frame, which equals the inertial one rotated by the spin angle
 * W(t) = phase0 + 2π t / period (t in world seconds).
 */
export interface BodyParams {
  id: string
  radius: number   // m, mean radius
  mu: number       // m³/s², G M
  terrain: TerrainParams
  spin: {
    period: number   // s, sidereal rotation period (> 0)
    phase0: number   // rad, rotation angle at world time 0
    poleRa: number   // deg, ICRS right ascension of the spin pole
    poleDec: number  // deg, ICRS declination of the spin pole
  }
  /** Heliocentric orbit, for bodies that orbit the Sun directly. */
  orbit?: HelioOrbit
  /** A thin atmosphere (atmosphere.ts); none if absent. */
  atmosphere?: AtmosphereParams
}

/** A body ready for simulation: its parameters plus what is built from them. */
export interface Body {
  params: BodyParams
  id: string
  radius: number
  mu: number
  terrain: Terrain
  /** Spin rate, rad/s, about +Y of the inertial frame. */
  omega: number
  /** ICRS → this body's inertial frame. */
  icrsToInertial: Matrix3
  /** Inertial frame → ICRS. */
  inertialToIcrs: Matrix3
}

const cache = new Map<string, Body>()

/** Bodies by the parameter object itself: worlds ask many times a tick, and spelling the parameters out is slow. */
const known = new WeakMap<BodyParams, Body>()

/** Build (once) the runtime body for these parameters. Parameters are never changed in place: a new object is a new body. */
export function getBody(params: BodyParams): Body {
  const seen = known.get(params)
  if (seen) return seen
  const key = JSON.stringify(params)
  let body = cache.get(key)
  if (!body) {
    const icrsToInertial = icrsToGameMatrix(params.spin.poleRa * DEG, params.spin.poleDec * DEG)
    body = {
      params,
      id: params.id,
      radius: params.radius,
      mu: params.mu,
      terrain: createTerrain(params.radius, params.terrain),
      omega: (2 * Math.PI) / params.spin.period,
      icrsToInertial,
      inertialToIcrs: icrsToInertial.clone().transpose(),
    }
    cache.set(key, body)
  }
  known.set(params, body)
  return body
}

export const G = 6.674e-11 // m³ kg⁻¹ s⁻²

/** mu for a uniform sphere of the given radius (m) and density (kg/m³). */
export function muFromDensity(radius: number, density: number): number {
  return G * density * (4 / 3) * Math.PI * radius ** 3
}

/** Gravitational acceleration vector at pos (point-mass field). */
export function gravityAccel(body: Body, pos: Vector3, target = new Vector3()): Vector3 {
  const r2 = pos.lengthSq()
  return target.copy(pos).multiplyScalar(-body.mu / (r2 * Math.sqrt(r2)))
}

/** Surface gravity (m/s²) at the mean radius. */
export function surfaceGravityOf(body: Body): number {
  return body.mu / (body.radius * body.radius)
}

// --- Rotation ---------------------------------------------------------------

/** Spin angle W at world time t (rad). */
export function spinAngle(body: Body, t: number): number {
  return body.params.spin.phase0 + body.omega * t
}

/**
 * Body-fixed → inertial at time t: a right-handed rotation by W about +Y
 * (three.js Matrix4.makeRotationY(W)). Safe in place (target may be v).
 */
export function toInertial(body: Body, t: number, v: Vector3, target = new Vector3()): Vector3 {
  const W = spinAngle(body, t)
  const c = Math.cos(W), s = Math.sin(W)
  const x = v.x, z = v.z
  return target.set(c * x + s * z, v.y, -s * x + c * z)
}

/** Inertial → body-fixed at time t. Safe in place. */
export function toBodyFixed(body: Body, t: number, v: Vector3, target = new Vector3()): Vector3 {
  const W = spinAngle(body, t)
  const c = Math.cos(W), s = Math.sin(W)
  const x = v.x, z = v.z
  return target.set(c * x - s * z, v.y, s * x + c * z)
}

/** Velocity of the body's surface (or of any point fixed to it) at inertial position p: ω × p. */
export function corotatingVelocity(body: Body, p: Vector3, target = new Vector3()): Vector3 {
  const w = body.omega
  return target.set(w * p.z, 0, -w * p.x)
}

const _b = new Vector3()
const _bn = new Vector3()

/**
 * The ground in the inertial frame at time t: the terrain functions of
 * terrain.ts, rotated with the body.
 */
export const ground = {
  /** Surface radius below the inertial point p. */
  radiusAt(body: Body, t: number, p: Vector3): number {
    toBodyFixed(body, t, p, _b)
    return body.terrain.radiusAt(_b.x, _b.y, _b.z)
  },
  /** Surface point below the inertial direction d. */
  surfacePoint(body: Body, t: number, d: Vector3, target = new Vector3()): Vector3 {
    toBodyFixed(body, t, d, _b)
    body.terrain.surfacePoint(_b.x, _b.y, _b.z, target)
    return toInertial(body, t, target, target)
  },
  /** Outward terrain normal below the inertial point p. */
  normalAt(body: Body, t: number, p: Vector3, target = new Vector3()): Vector3 {
    toBodyFixed(body, t, p, _b)
    body.terrain.normalAt(_b, _bn)
    return toInertial(body, t, _bn, target)
  },
}
