import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ASTEROID } from './asteroid.js'
import { latLon, orbitalElements } from './orbit.js'

const g = ASTEROID.surfaceGravity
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
  const vc = Math.sqrt(g * r)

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

  it('vertical hop: plane angles undefined, apoapsis from energy', () => {
    const pos = new Vector3(0, R + 10, 0)
    const el = orbitalElements(pos, new Vector3(0, 5, 0), ASTEROID)
    expect(el.inc).toBeNull()
    expect(el.lan).toBeNull()
    expect(el.apo).toBeCloseTo(10 + 25 / (2 * g), 6)
    expect(el.verticalSpeed).toBeCloseTo(5)
  })
})
