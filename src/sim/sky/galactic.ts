import { Vector3 } from 'three'
import { DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'

// North galactic pole and the galactic centre direction, ICRS (J2000).
const NGP = radecToVector(192.85948 * DEG, 27.12825 * DEG)

/** Galactic latitude (rad) of an ICRS unit vector. */
export function galacticLatitude(v: Vector3): number {
  return Math.asin(Math.max(-1, Math.min(1, v.dot(NGP))))
}
