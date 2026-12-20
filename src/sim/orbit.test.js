import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ASTEROID } from './asteroid.js'
import { latLon, orbitalElements } from './orbit.js'

const mu = ASTEROID.mu
const R = ASTEROID.radius

describe('latLon', () => {
  it('measures longitude eastward, the direction of rotation about +Y', () => {
    expect(latLon(new Vector3(1, 0, 0)).lon).toBeCloseTo(0)
    expect(latLon(new Vector3(0, 0, -1)).lon).toBeCloseTo(90)
    expect(latLon(new Vector3(0, 1, 0)).lat).toBeCloseTo(90)
  })
})

describe('orbitalElements', () => {
  const r = 1300
  const vc = Math.sqrt(mu / r)

  it('circular eastward equatorial orbit: inc 0, apo = per, node undefined', () => {
    const el = orbitalElements(new Vector3(r, 0, 0), new Vector3(0, 0, -vc), ASTEROID)
    expect(el.inc).toBeCloseTo(0)
    expect(el.lan).toBeNull()
    expect(el.apo).toBeCloseTo(r - R, 3)
    expect(el.per).toBeCloseTo(r - R, 3)
  })

  it('inclined orbit at its ascending node', () => {
    const i = 30 * Math.PI / 180
    const el = orbitalElements(
      new Vector3(r, 0, 0), new Vector3(0, vc * Math.sin(i), -vc * Math.cos(i)), ASTEROID)
    expect(el.inc).toBeCloseTo(30)
    expect(el.lan).toBeCloseTo(0)
    expect(el.arl).toBeCloseTo(0)
  })

  it('circular orbit has the Kepler period', () => {
    const el = orbitalElements(new Vector3(r, 0, 0), new Vector3(0, 0, -vc), ASTEROID)
    expect(el.ecc).toBeLessThan(1e-9)
    expect(el.period).toBeCloseTo(2 * Math.PI * Math.sqrt(r ** 3 / mu), 6)
  })

  it('vertical hop: plane angles undefined, apex from energy, periapsis at the centre', () => {
    const pos = new Vector3(0, R + 10, 0)
    const el = orbitalElements(pos, new Vector3(0, 5, 0), ASTEROID)
    expect(el.inc).toBeNull()
    expect(el.lan).toBeNull()
    const apex = -mu / (25 / 2 - mu / (R + 10))
    expect(el.apo).toBeCloseTo(apex - R, 6)
    expect(el.per).toBeCloseTo(-R, 6)
    expect(el.verticalSpeed).toBeCloseTo(5)
  })

  it('escape trajectory has infinite apoapsis and no period', () => {
    const el = orbitalElements(new Vector3(r, 0, 0), new Vector3(0, 0, -1.5 * vc * Math.SQRT2), ASTEROID)
    expect(el.apo).toBe(Infinity)
    expect(el.period).toBeNull()
    expect(el.ecc).toBeGreaterThan(1)
  })
})
