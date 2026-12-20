import { Vector3 } from 'three'
import { gravityAt } from './asteroid.js'

const DEG = 180 / Math.PI

/**
 * Body-fixed frame conventions: +Y is the north pole, longitude is 0 along +X
 * and increases eastward, where east is the direction of positive (right-hand)
 * rotation about +Y, i.e. from +X towards -Z. Prograde orbits therefore have
 * angular momentum along +Y and inclination below 90°.
 */
export function latLon(pos) {
  const r = pos.length()
  const lat = Math.asin(Math.max(-1, Math.min(1, pos.y / r))) * DEG
  const lon = Math.atan2(-pos.z, pos.x) * DEG
  return { lat, lon }
}

const _h = new Vector3()
const _node = new Vector3()
const _rHat = new Vector3()
const _tmp = new Vector3()

/**
 * Orbital state for motion in the body's (constant-magnitude) radial field.
 *
 * Returns { speed, verticalSpeed, inc, lan, arl, apo, per }; apo and per are
 * altitudes above the mean radius (per is negative when the path dips inside
 * the body). Angles are null when undefined: inc/lan/arl for near-radial
 * motion, lan/arl for near-equatorial orbits.
 */
export function orbitalElements(pos, vel, body) {
  const g = gravityAt(body)
  const R = body.radius
  const r = pos.length()
  const v = vel.length()
  _rHat.copy(pos).divideScalar(r)

  const out = {
    speed: v,
    verticalSpeed: vel.dot(_rHat),
    inc: null, lan: null, arl: null, apo: null, per: null,
  }

  _h.crossVectors(pos, vel)
  const L = _h.length()

  // Turning points of the radial motion: E = L²/(2r²) + g r, i.e. the roots of
  // f(r) = g r³ - E r² + L²/2 (one inside, one outside r_eq = cbrt(L²/g)).
  const E = v * v / 2 + g * r
  if (L < 1e-9) {
    out.apo = E / g - R
    out.per = -R
  } else {
    const L2h = L * L / 2
    const f = (rr) => g * rr * rr * rr - E * rr * rr + L2h
    const rEq = Math.cbrt(L * L / g)
    let lo = 0, hi = rEq
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2
      if (f(mid) > 0) lo = mid; else hi = mid
    }
    out.per = (lo + hi) / 2 - R
    lo = rEq; hi = Math.max(2 * rEq, 2 * r)
    while (f(hi) < 0) hi *= 2
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2
      if (f(mid) < 0) lo = mid; else hi = mid
    }
    out.apo = (lo + hi) / 2 - R
  }

  // Plane orientation is meaningless for a (nearly) vertical trajectory.
  if (L < 1e-3 * r * v || v < 1e-6) return out

  _h.divideScalar(L)
  out.inc = Math.acos(Math.max(-1, Math.min(1, _h.y))) * DEG

  // Ascending node: north × h.
  _node.set(_h.z, 0, -_h.x)
  const nLen = _node.length()
  if (nLen < 1e-6) return out // equatorial: node undefined
  _node.divideScalar(nLen)

  let lan = Math.atan2(-_node.z, _node.x) * DEG
  if (lan < 0) lan += 360
  out.lan = lan

  // Argument of latitude: angle from the node to the position, in the orbit's direction.
  const sinU = _tmp.crossVectors(_node, _rHat).dot(_h)
  const cosU = _node.dot(_rHat)
  let arl = Math.atan2(sinU, cosU) * DEG
  if (arl < 0) arl += 360
  out.arl = arl

  return out
}
