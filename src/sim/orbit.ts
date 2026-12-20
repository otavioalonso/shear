import { Vector3 } from 'three'
import type { Body } from './body'
import { orbitShape } from './kepler'

const DEG = 180 / Math.PI

/**
 * Body-fixed frame conventions: +Y is the north pole, longitude is 0 along +X
 * and increases eastward, where east is the direction of positive (right-hand)
 * rotation about +Y, i.e. from +X towards -Z. Prograde orbits therefore have
 * angular momentum along +Y and inclination below 90°.
 */
export function latLon(pos: Vector3): { lat: number, lon: number } {
  const r = pos.length()
  const lat = Math.asin(Math.max(-1, Math.min(1, pos.y / r))) * DEG
  const lon = Math.atan2(-pos.z, pos.x) * DEG
  return { lat, lon }
}

const _hHat = new Vector3()
const _node = new Vector3()
const _rHat = new Vector3()
const _tmp = new Vector3()

/**
 * Orbital state in the body's inverse-square field, for display.
 *
 * Returns { speed, verticalSpeed, ecc, period, inc, lan, arl, apo, per }.
 * apo and per are altitudes above the mean radius: per is negative when the
 * orbit dips inside the body (-radius for a straight up-and-down path), apo
 * is Infinity on an escape trajectory. Angles are null when undefined:
 * inc/lan/arl for near-vertical motion, lan/arl for near-equatorial orbits.
 */
export interface OrbitalElements {
  speed: number
  verticalSpeed: number
  ecc: number
  period: number | null
  apo: number
  per: number
  inc: number | null
  lan: number | null
  arl: number | null
}

export function orbitalElements(pos: Vector3, vel: Vector3, body: Body): OrbitalElements {
  const R = body.radius
  const r = pos.length()
  const v = vel.length()
  _rHat.copy(pos).divideScalar(r)

  const shape = orbitShape(pos, vel, body.mu)
  const out: OrbitalElements = {
    speed: v,
    verticalSpeed: vel.dot(_rHat),
    ecc: shape.e,
    period: shape.period,
    apo: shape.ra - R,
    per: shape.rp - R,
    inc: null, lan: null, arl: null,
  }

  // Plane orientation is meaningless for a (nearly) vertical trajectory.
  const L = shape.h.length()
  if (L < 1e-3 * r * v || v < 1e-6) return out

  _hHat.copy(shape.h).divideScalar(L)
  out.inc = Math.acos(Math.max(-1, Math.min(1, _hHat.y))) * DEG

  // Ascending node: north × h.
  _node.set(_hHat.z, 0, -_hHat.x)
  const nLen = _node.length()
  if (nLen < 1e-6) return out // equatorial: node undefined
  _node.divideScalar(nLen)

  let lan = Math.atan2(-_node.z, _node.x) * DEG
  if (lan < 0) lan += 360
  out.lan = lan

  // Argument of latitude: angle from the node to the position, in the orbit's direction.
  const sinU = _tmp.crossVectors(_node, _rHat).dot(_hHat)
  const cosU = _node.dot(_rHat)
  let arl = Math.atan2(sinU, cosU) * DEG
  if (arl < 0) arl += 360
  out.arl = arl

  return out
}
