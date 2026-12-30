import { Vector3 } from 'three'
import { DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'

/**
 * The part of the sky kept for the great survey: 28° by 28° in Fornax,
 * Eridanus and Horologium, away from the Milky Way, up a third of the time
 * from the observatory, and part of what the Dark Energy Survey mapped. The
 * Chandra Deep Field South, with its redshifts, lies in it.
 *
 * It is laid flat by Lambert's azimuthal equal-area projection. Shapes in
 * it are off by a quarter of the square of the distance from its middle, in
 * radians: 0.7 % on average over the patch, 3 % in its corners. Working on
 * the plane, as everything here does, leaves that out.
 */
export const PATCH = { ra: 50, dec: -35, side: 28, name: 'Fornax' } as const

/** The grid that the matter in front of it, and its shear, are worked out on: larger than the patch, since it repeats. */
export const GRID = { n: 1024, side: 32 * DEG, pixel: (32 * DEG) / 1024 } as const // 1.875′

const centre = radecToVector(PATCH.ra * DEG, PATCH.dec * DEG)
const east = new Vector3(-Math.sin(PATCH.ra * DEG), Math.cos(PATCH.ra * DEG), 0)
const north = centre.clone().cross(east)

/** Direction (ICRS unit vector) → place on the plane, rad, x to the east and y to the north; null on the far side of the sky. */
export function toPlane(u: Vector3): [number, number] | null {
  const c = u.dot(centre)
  if (c < 0) return null
  const k = Math.sqrt(2 / (1 + c))
  return [k * u.dot(east), k * u.dot(north)]
}

export function fromPlane(x: number, y: number, target = new Vector3()): Vector3 {
  const r2 = x * x + y * y, s = Math.sqrt(Math.max(0, 1 - r2 / 4))
  return target.copy(centre).multiplyScalar(1 - r2 / 2).addScaledVector(east, x * s).addScaledVector(north, y * s)
}

/** Where true north points at a direction: its angle on the plane from +y towards +x, rad. */
export function northOnPlane(u: Vector3): number {
  const step = 1e-5, dec = Math.asin(u.z), ra = Math.atan2(u.y, u.x)
  const a = toPlane(radecToVector(ra, dec - step)), b = toPlane(radecToVector(ra, dec + step))
  return a && b ? Math.atan2(b[0] - a[0], b[1] - a[1]) : 0
}

/** Does a cone about `centre` reach into the patch? */
export function inPatch(centre: Vector3, radius: number): boolean {
  const p = toPlane(centre), reach = (PATCH.side / 2) * DEG + 1.05 * radius
  return !!p && Math.abs(p[0]) < reach && Math.abs(p[1]) < reach
}
