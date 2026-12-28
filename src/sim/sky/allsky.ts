import { Vector3 } from 'three'
import { toInertial, type Body } from '../body'
import { DEG } from '../astro/constants'
import { radecToVector, vectorToRadec } from '../astro/frames'
import { load, type Vec3 } from '../vec'

/**
 * The whole sky over a site as a round chart: the zenith in the middle, the
 * horizon round the edge, north up and east to the left, as you see it lying
 * on your back. Distance from the middle is proportional to the zenith angle
 * (the azimuthal equidistant projection; Snyder 1987, "Map projections: a
 * working manual", USGS PP 1395, §25), so that altitudes read off evenly.
 */
export class AllSky {
  /** Local up, north (towards the spin pole) and east, unit vectors in the inertial frame. */
  readonly up: Vector3
  readonly north: Vector3
  readonly east: Vector3
  private v = new Vector3()

  constructor(readonly body: Body, readonly t: number, site: Readonly<Vec3>) {
    this.up = toInertial(body, t, load(site)).normalize()
    this.north = new Vector3(0, 1, 0).addScaledVector(this.up, -this.up.y)
    if (this.north.lengthSq() < 1e-12) this.north.set(1, 0, 0) // at a pole any way will do
    this.north.normalize()
    this.east = this.north.clone().cross(this.up)
  }

  /** Where a direction (inertial, unit) falls: x right, y up, the horizon at radius 1; and its altitude, deg. */
  project(dir: Vector3): { x: number, y: number, alt: number } {
    const z = Math.max(-1, Math.min(1, dir.dot(this.up)))
    const n = dir.dot(this.north), e = dir.dot(this.east), h = Math.hypot(n, e)
    const r = Math.acos(z) / (Math.PI / 2)
    return { x: h ? (-e / h) * r : 0, y: h ? (n / h) * r : 0, alt: Math.asin(z) / DEG }
  }

  /** The same for ICRS coordinates, deg. */
  projectRadec(ra: number, dec: number) {
    return this.project(radecToVector(ra * DEG, dec * DEG, this.v).applyMatrix3(this.body.icrsToInertial))
  }

  /** The ICRS coordinates (deg) of a point of the chart; null outside the horizon. */
  unproject(x: number, y: number): { ra: number, dec: number } | null {
    const r = Math.hypot(x, y)
    if (r > 1) return null
    const zenith = r * (Math.PI / 2), s = r ? Math.sin(zenith) / r : 0
    const d = this.up.clone().multiplyScalar(Math.cos(zenith)).addScaledVector(this.north, y * s).addScaledVector(this.east, -x * s)
    const { ra, dec } = vectorToRadec(d.applyMatrix3(this.body.inertialToIcrs))
    return { ra: ra / DEG, dec: dec / DEG }
  }
}
