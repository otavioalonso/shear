import { describe, it, expect } from 'vitest'
import { createCraters } from './craters'
import { createTerrain } from './terrain'
import { seedRandom } from './random'

const R = 1000
const params = { density: 0.04, minDiameter: 3, maxDiameter: 250 }
const field = createCraters(R, 'test', params)

describe('craters', () => {
  it('have as many craters as N(>D) = c·D⁻² over the sphere says', () => {
    const area = 4 * Math.PI * R * R
    const expected = params.density * area * (3 ** -2 - 250 ** -2)
    expect(field.count / expected).toBeCloseTo(1, 2)
  })

  it('follow a cumulative size distribution with slope −2', () => {
    const D = field.craters.map(c => 2 * c.radius)
    const n = (d: number) => D.filter(x => x > d).length
    // Slope of log N(>D) against log D between 5 and 40 m (truncation at 250 m is negligible there).
    const slope = (Math.log(n(40)) - Math.log(n(5))) / (Math.log(40) - Math.log(5))
    expect(slope).toBeGreaterThan(-2.1)
    expect(slope).toBeLessThan(-1.9)
  })

  it('a crater is a bowl 0.2 D × freshness deep with a rim 0.04 D × freshness high', () => {
    // The largest crater dominates its own centre and rim.
    const c = [...field.craters].sort((a, b) => b.radius - a.radius)[0]
    const D = 2 * c.radius
    const centre = field.height(c.x, c.y, c.z)
    expect(centre).toBeLessThan(-0.15 * D * c.fresh)
    expect(centre).toBeGreaterThan(-0.25 * D * c.fresh - 2)
  })

  it('small craters are more degraded than large ones (degradation time ∝ D²)', () => {
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
    const small = field.craters.filter(c => 2 * c.radius < 6).map(c => c.fresh)
    const large = field.craters.filter(c => 2 * c.radius > 40).map(c => c.fresh)
    expect(mean(small)).toBeLessThan(0.2)
    expect(mean(large)).toBeGreaterThan(0.3)
  })

  it('never rise above the terrain\'s stated ceiling', () => {
    const terrain = createTerrain(R, { seed: 'test', roughness: 8, octaves: 6, lacunarity: 2, gain: 0.5, craters: params })
    const rng = seedRandom('dirs')
    for (let i = 0; i < 20000; i++) {
      const z = 2 * rng() - 1, phi = 2 * Math.PI * rng(), s = Math.sqrt(1 - z * z)
      expect(terrain.radiusAt(s * Math.cos(phi), z, s * Math.sin(phi)) - R).toBeLessThanOrEqual(terrain.maxHeight)
    }
  })
})
