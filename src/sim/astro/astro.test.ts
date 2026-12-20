import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ASTEROID, ASTEROID_PARAMS, UNIVERSE_DEFAULTS } from '../asteroid'
import { corotatingVelocity, toBodyFixed, toInertial } from '../body'
import { AU, DAY, DEG } from './constants'
import { eclipticToIcrs, icrsToEcliptic, icrsToGameMatrix, radecToVector, vectorToRadec } from './frames'
import { eccentricAnomaly, helioPeriod, helioPosition } from './heliocentric'
import { sunDirection } from './sun'

describe('frames', () => {
  it('ra/dec round trip', () => {
    const { ra, dec } = vectorToRadec(radecToVector(1.2, -0.4))
    expect(ra).toBeCloseTo(1.2, 12)
    expect(dec).toBeCloseTo(-0.4, 12)
  })

  it('ecliptic north pole is at RA 18h, Dec +66.56°', () => {
    const { ra, dec } = vectorToRadec(eclipticToIcrs(new Vector3(0, 0, 1)))
    expect(ra / DEG).toBeCloseTo(270, 6)
    expect(dec / DEG).toBeCloseTo(90 - 23.4392911, 6)
    const back = icrsToEcliptic(eclipticToIcrs(new Vector3(0.3, -0.5, 0.8)))
    expect(back.distanceTo(new Vector3(0.3, -0.5, 0.8))).toBeLessThan(1e-12)
  })

  it('the game frame puts the spin pole on +Y and is a proper rotation', () => {
    const m = icrsToGameMatrix(112.5 * DEG, 38.2 * DEG)
    const pole = radecToVector(112.5 * DEG, 38.2 * DEG).applyMatrix3(m)
    expect(pole.distanceTo(new Vector3(0, 1, 0))).toBeLessThan(1e-12)
    expect(m.determinant()).toBeCloseTo(1, 12)
  })
})

describe('heliocentric orbit', () => {
  const orbit = ASTEROID_PARAMS.orbit!

  it('solves Kepler\'s equation', () => {
    for (const [M, e] of [[0.3, 0.1], [2.5, 0.6], [5, 0.95]]) {
      const E = eccentricAnomaly(M, e)
      expect(E - e * Math.sin(E)).toBeCloseTo(M, 12)
    }
  })

  it('returns to the same place after one period and stays between perihelion and aphelion', () => {
    const P = helioPeriod(orbit) / DAY
    const a = helioPosition(orbit, 2460000)
    const b = helioPosition(orbit, 2460000 + P)
    expect(a.distanceTo(b) / AU).toBeLessThan(1e-9)
    expect(P / 365.25).toBeCloseTo(Math.pow(2.65, 1.5), 2) // Kepler's third law in years
    for (let d = 0; d < P; d += 50) {
      const r = helioPosition(orbit, 2460000 + d).length() / AU
      expect(r).toBeGreaterThanOrEqual(2.65 * (1 - 0.12) - 1e-9)
      expect(r).toBeLessThanOrEqual(2.65 * (1 + 0.12) + 1e-9)
    }
  })

  it('puts the Sun at the right brightness and size', () => {
    const sun = sunDirection(ASTEROID, UNIVERSE_DEFAULTS.epochJD, 0)
    expect(sun.direction.length()).toBeCloseTo(1, 12)
    expect(sun.vmag).toBeCloseTo(-26.74 + 5 * Math.log10(sun.distanceAU), 9)
    expect(sun.angularRadius / DEG).toBeCloseTo(0.2666 / sun.distanceAU, 3)
  })
})

describe('body rotation', () => {
  it('toInertial and toBodyFixed are inverses, and ω × r is the velocity of a fixed point', () => {
    const p = new Vector3(300, 700, -200)
    const t = 1234.5
    expect(toBodyFixed(ASTEROID, t, toInertial(ASTEROID, t, p)).distanceTo(p)).toBeLessThan(1e-9)
    const dt = 1e-3
    const a = toInertial(ASTEROID, t, p)
    const b = toInertial(ASTEROID, t + dt, p)
    const v = b.sub(a).divideScalar(dt)
    expect(v.distanceTo(corotatingVelocity(ASTEROID, a))).toBeLessThan(1e-6)
  })

  it('turns once per sidereal period', () => {
    const p = new Vector3(1000, 0, 0)
    const q = toInertial(ASTEROID, ASTEROID_PARAMS.spin.period, p)
    expect(q.distanceTo(toInertial(ASTEROID, 0, p))).toBeLessThan(1e-6)
  })
})
