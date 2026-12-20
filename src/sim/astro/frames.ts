import { Matrix3, Vector3 } from 'three'
import { OBLIQUITY_J2000 } from './constants'

/**
 * Celestial frames.
 *
 * - ICRS: equatorial J2000 (x towards RA 0, z towards the north celestial pole).
 * - Ecliptic J2000: x the same, z towards the ecliptic north pole.
 * - Game inertial frame of a body: centred on the body, +Y along its spin
 *   pole, +X towards the ascending node of its equator on the ICRS equator
 *   (the IAU convention for prime meridians), +Z = X × Y. The scene and the
 *   physics use this frame; the body rotates about +Y within it.
 */

export function radecToVector(ra: number, dec: number, target = new Vector3()): Vector3 {
  const c = Math.cos(dec)
  return target.set(c * Math.cos(ra), c * Math.sin(ra), Math.sin(dec))
}

export function vectorToRadec(v: Vector3): { ra: number, dec: number } {
  const r = v.length()
  let ra = Math.atan2(v.y, v.x)
  if (ra < 0) ra += 2 * Math.PI
  return { ra, dec: Math.asin(Math.max(-1, Math.min(1, v.z / r))) }
}

const cosE = Math.cos(OBLIQUITY_J2000)
const sinE = Math.sin(OBLIQUITY_J2000)

/** Ecliptic J2000 → ICRS (a rotation by the obliquity about x). */
export function eclipticToIcrs(v: Vector3, target = new Vector3()): Vector3 {
  return target.set(v.x, cosE * v.y - sinE * v.z, sinE * v.y + cosE * v.z)
}

export function icrsToEcliptic(v: Vector3, target = new Vector3()): Vector3 {
  return target.set(v.x, cosE * v.y + sinE * v.z, -sinE * v.y + cosE * v.z)
}

/**
 * The rotation taking ICRS vectors to a body's game inertial frame, for a
 * spin pole at (poleRa, poleDec).
 */
export function icrsToGameMatrix(poleRa: number, poleDec: number): Matrix3 {
  const Y = radecToVector(poleRa, poleDec)
  const X = new Vector3(0, 0, 1).cross(Y)
  if (X.lengthSq() < 1e-12) X.set(1, 0, 0) // pole at the celestial pole
  X.normalize()
  const Z = new Vector3().crossVectors(X, Y)
  // Rows are the game axes expressed in ICRS.
  return new Matrix3().set(
    X.x, X.y, X.z,
    Y.x, Y.y, Y.z,
    Z.x, Z.y, Z.z,
  )
}
