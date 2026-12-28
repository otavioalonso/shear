import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { newHomeWorld } from '../home'
import { corotatingVelocity } from '../body'
import { altitudeAt, bodyOf } from '../world'
import { AllSky } from './allsky'

const world = newHomeWorld('me'), body = bodyOf(world, 'home'), site = world.structures.derelict.site
const chart = new AllSky(body, 5000, site)

describe('the chart of the whole sky', () => {
  it('puts the zenith in the middle, the pole to the north, and east on the left', () => {
    expect(Math.hypot(chart.project(chart.up).x, chart.project(chart.up).y)).toBeLessThan(1e-6)
    const pole = chart.project(new Vector3(0, 1, 0))
    expect(Math.abs(pole.x)).toBeLessThan(1e-9)
    // The ground turns towards the east.
    const way = corotatingVelocity(body, chart.up.clone().multiplyScalar(body.radius)).normalize()
    expect(chart.project(way).x).toBeCloseTo(-1, 6)
  })

  it('reads altitudes evenly, the same as the telescope\'s own limits, and gives back what you click', () => {
    for (const [x, y] of [[0.3, 0.2], [-0.7, 0.1], [0, -0.9], [0.01, 0]]) {
      const at = chart.unproject(x, y)!
      expect(altitudeAt(body, 5000, site, at.ra, at.dec)).toBeCloseTo(90 * (1 - Math.hypot(x, y)), 5)
      const p = chart.projectRadec(at.ra, at.dec)
      expect(p.x).toBeCloseTo(x, 9)
      expect(p.y).toBeCloseTo(y, 9)
    }
    expect(chart.unproject(0.9, 0.9)).toBeNull()
  })
})
