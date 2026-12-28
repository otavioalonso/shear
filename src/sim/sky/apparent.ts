import { Vector3 } from 'three'
import { J2000 } from '../astro/constants'
import { radecToVector } from '../astro/frames'

const MAS = Math.PI / (180 * 3600 * 1000)
const AU_PER_PC = 206264.806

/**
 * Apparent direction (ICRS unit vector) of a star seen at Julian date jd from
 * an observer at heliocentric position `observerAU` (ICRS, AU): proper motion
 * from J2000, then parallax. Aberration is not applied: it shifts the whole
 * field together and is absorbed by astrometric calibration.
 */
export function apparentDirection(
  ra: number, dec: number, pmra: number, pmdec: number, parallax: number,
  jd: number, observerAU: Vector3 | null, target = new Vector3(),
): Vector3 {
  const years = (jd - J2000) / 365.25
  const cd = Math.max(1e-9, Math.cos(dec))
  radecToVector(ra + (pmra * years * MAS) / cd, dec + pmdec * years * MAS, target)
  if (parallax > 0 && observerAU) {
    const dist = (AU_PER_PC * 1000) / parallax // AU
    target.multiplyScalar(dist).sub(observerAU).normalize()
  }
  return target
}
