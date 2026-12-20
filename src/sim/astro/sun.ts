import { Vector3 } from 'three'
import type { Body } from '../body'
import { AU, SUN_RADIUS, SUN_V_1AU } from './constants'
import { helioPosition } from './heliocentric'
import { julianDate } from './time'

export interface SunView {
  /** Unit vector from the body towards the Sun, in the body's inertial frame. */
  direction: Vector3
  distanceAU: number
  /** Apparent V magnitude of the Sun from the body. */
  vmag: number
  /** Angular radius, rad. */
  angularRadius: number
}

/**
 * Where the Sun is, seen from a body on a heliocentric orbit, at world time t.
 * (Geometric: light time and aberration are ignored, both far below a pixel
 * for anything the game measures with the Sun.)
 */
export function sunDirection(body: Body, epochJD: number, t: number): SunView {
  const orbit = body.params.orbit
  if (!orbit) throw new Error(`body ${body.id} has no heliocentric orbit`)
  const r = helioPosition(orbit, julianDate(epochJD, t))
  const d = r.length()
  const direction = r.clone().multiplyScalar(-1 / d).applyMatrix3(body.icrsToInertial)
  return {
    direction,
    distanceAU: d / AU,
    vmag: SUN_V_1AU + 5 * Math.log10(d / AU),
    angularRadius: Math.asin(SUN_RADIUS / d),
  }
}
