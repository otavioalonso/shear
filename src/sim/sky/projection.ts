import { Vector3 } from 'three'
import { DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'

/**
 * Gnomonic (tangent-plane) projection, as used for images.
 *
 * Standard coordinates (ξ, η) are radians on the plane tangent to the sky at
 * the field centre: ξ towards east, η towards north. The detector is rotated
 * by the position angle θ (east of north) of its +y axis; with θ = 0, +y is
 * north and +x is west (north up, east left: the sky as seen, not a map).
 * Pixel (0, 0) is the centre of the first pixel; the field centre is at
 * ((nx − 1)/2, (ny − 1)/2).
 */
export interface TangentPlane {
  centre: Vector3
  east: Vector3
  north: Vector3
}

export function tangentPlane(raDeg: number, decDeg: number): TangentPlane {
  const centre = radecToVector(raDeg * DEG, decDeg * DEG)
  const east = new Vector3(0, 0, 1).cross(centre)
  if (east.lengthSq() < 1e-20) east.set(0, 1, 0) // at a celestial pole
  east.normalize()
  const north = new Vector3().crossVectors(centre, east)
  return { centre, east, north }
}

/** Standard coordinates of the unit vector s, or null if it is behind the plane. */
export function toStandard(tp: TangentPlane, s: Vector3): [number, number] | null {
  const d = s.dot(tp.centre)
  if (d <= 1e-9) return null
  return [s.dot(tp.east) / d, s.dot(tp.north) / d]
}

/** Unit vector of standard coordinates (ξ, η). */
export function fromStandard(tp: TangentPlane, xi: number, eta: number, target = new Vector3()): Vector3 {
  return target.copy(tp.centre).addScaledVector(tp.east, xi).addScaledVector(tp.north, eta).normalize()
}

/** Detector pixel of standard coordinates, for a pixel scale (rad/pixel) and position angle (deg). */
export function standardToPixel(
  xi: number, eta: number, scale: number, rotationDeg: number, nx: number, ny: number,
): [number, number] {
  const c = Math.cos(rotationDeg * DEG), s = Math.sin(rotationDeg * DEG)
  const u = -xi * c + eta * s
  const v = xi * s + eta * c
  return [(nx - 1) / 2 + u / scale, (ny - 1) / 2 + v / scale]
}

/** Inverse of standardToPixel. */
export function pixelToStandard(
  x: number, y: number, scale: number, rotationDeg: number, nx: number, ny: number,
): [number, number] {
  const c = Math.cos(rotationDeg * DEG), s = Math.sin(rotationDeg * DEG)
  const u = (x - (nx - 1) / 2) * scale
  const v = (y - (ny - 1) / 2) * scale
  return [-u * c + v * s, u * s + v * c]
}
