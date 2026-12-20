import { Vector3 } from 'three'
import { AU, DAY, DEG, GM_SUN } from './constants'
import { eclipticToIcrs } from './frames'

/**
 * Keplerian heliocentric orbit, ecliptic J2000 elements. Angles in degrees,
 * as orbital elements are usually published.
 */
export interface HelioOrbit {
  a: number        // AU
  e: number
  i: number        // deg
  node: number     // deg, longitude of the ascending node
  peri: number     // deg, argument of perihelion
  M0: number       // deg, mean anomaly at epochJD
  epochJD: number
}

/** Solve Kepler's equation M = E - e sin E for an ellipse (Newton). */
export function eccentricAnomaly(M: number, e: number): number {
  let E = e < 0.8 ? M : Math.PI
  for (let i = 0; i < 50; i++) {
    const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E))
    E -= d
    if (Math.abs(d) < 1e-14) break
  }
  return E
}

/** Heliocentric position in ICRS (metres) at Julian date jd. */
export function helioPosition(orbit: HelioOrbit, jd: number, target = new Vector3()): Vector3 {
  const a = orbit.a * AU
  const n = Math.sqrt(GM_SUN / (a * a * a)) // rad/s
  let M = orbit.M0 * DEG + n * (jd - orbit.epochJD) * DAY
  M = ((M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  const E = eccentricAnomaly(M, orbit.e)
  // Position in the orbital plane, periapsis along x.
  const xp = a * (Math.cos(E) - orbit.e)
  const yp = a * Math.sqrt(1 - orbit.e * orbit.e) * Math.sin(E)
  const [O, w, i] = [orbit.node * DEG, orbit.peri * DEG, orbit.i * DEG]
  const cO = Math.cos(O), sO = Math.sin(O), cw = Math.cos(w), sw = Math.sin(w), ci = Math.cos(i), si = Math.sin(i)
  const ecl = new Vector3(
    (cO * cw - sO * sw * ci) * xp + (-cO * sw - sO * cw * ci) * yp,
    (sO * cw + cO * sw * ci) * xp + (-sO * sw + cO * cw * ci) * yp,
    (sw * si) * xp + (cw * si) * yp,
  )
  return eclipticToIcrs(ecl, target)
}

/** Orbital period in seconds. */
export function helioPeriod(orbit: HelioOrbit): number {
  const a = orbit.a * AU
  return 2 * Math.PI * Math.sqrt(a * a * a / GM_SUN)
}
