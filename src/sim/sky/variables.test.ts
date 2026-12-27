import { describe, it, expect } from 'vitest'
import { radecToVector } from '../astro/frames'
import { DEG } from '../astro/constants'
import { loadCatalog } from '../../testing/catalog'
import { IC1613, lightFainterThan, starsBrighterThan, totalV } from './resolved'
import { createSkyModel } from './model'
import { heliocentricJD, magnitudeAt, magnitudeAtPhase, type VariableStar } from './variables'

const star = (over: Partial<VariableStar> = {}): VariableStar => ({
  name: 'Test', type: 'cepheid', ra: 0, dec: 0, pmra: 0, pmdec: 0, parallax: 1, parallaxErr: 0.02, bv: 0.7, ebv: 0.1,
  vmag: 7, period: 10, epoch: 2461000, fourier: [[0.35, 1.2], [0.14, 4], [0.05, 1]], ...over,
})

describe('variable stars', () => {
  it('shine on average as brightly as their mean magnitude says: the mean is of flux, not of magnitudes', () => {
    const v = star()
    let flux = 0, mags = 0
    for (let i = 0; i < 1000; i++) {
      const m = magnitudeAtPhase(v, i / 1000)
      flux += 10 ** (-0.4 * m) / 1000
      mags += m / 1000
    }
    expect(-2.5 * Math.log10(flux)).toBeCloseTo(7, 4)
    expect(mags).toBeGreaterThan(7.03) // the mean of the magnitudes is fainter
  })
  it('repeat with their period', () => {
    const v = star()
    expect(magnitudeAt(v, 2461003.3, [0, 0, 0])).toBeCloseTo(magnitudeAt(v, 2461003.3 + 70, [0, 0, 0]), 6)
    expect(magnitudeAt(v, 2461003.3, [0, 0, 0])).not.toBeCloseTo(magnitudeAt(v, 2461008.3, [0, 0, 0]), 1)
  })
  it('are seen early by an observer nearer to them: 499 s per AU of light travel', () => {
    expect((heliocentricJD(0, [35, 0, 0], 0, 0) - 0) * 86400).toBeCloseTo(35 * 499.005, 0)
    expect(heliocentricJD(0, [35, 0, 0], 90, 0)).toBeCloseTo(0, 9)
  })
})

describe('the sky with variable stars', () => {
  const catalog = loadCatalog()
  // A variable where a real catalog star is: β Doradus, HIP 26069.
  const i = catalog.hip.indexOf(26069)
  const v = star({ name: 'Bet Dor', ra: catalog.ra[i] / DEG, dec: catalog.dec[i] / DEG, vmag: 3.75 })
  const sky = createSkyModel({ ...catalog, variables: [v] }, 'seed')
  it('puts a variable star in the place of its catalog entry, once', () => {
    const q = { ra: v.ra * DEG, dec: v.dec * DEG, radius: 0.1 * DEG, magLimit: 12 }
    const at = radecToVector(q.ra, q.dec)
    const here = sky.stars(q).filter(s => radecToVector(s.ra, s.dec).distanceTo(at) < 1e-5)
    expect(here).toHaveLength(1)
    expect(here[0].variable).toBe(v)
    expect(sky.variables()).toEqual([v])
    expect(createSkyModel(catalog, 'seed').stars(q).length).toBe(sky.stars(q).length)
  })
})

describe('IC 1613', () => {
  it('has the whole galaxy\'s light: V = 9.7, near the 9.9 in the RC3', () => {
    expect(totalV(IC1613)).toBeGreaterThan(9.5)
    expect(totalV(IC1613)).toBeLessThan(10)
  })
  it('shares its light between the stars a frame shows and the glow of the rest', () => {
    const sky = createSkyModel(loadCatalog(), 'seed')
    const bare = createSkyModel(loadCatalog(), 'seed').stars({ ra: 20 * DEG, dec: 2 * DEG, radius: 0.35 * DEG, magLimit: 24 })
    const stars = sky.stars({ ra: IC1613.ra * DEG, dec: IC1613.dec * DEG, radius: 0.35 * DEG, magLimit: 24 })
    const own = stars.filter(s => s.id.startsWith('IC 1613'))
    expect(own.length).toBeGreaterThan(5 * bare.length)
    expect(Math.abs(own.length / starsBrighterThan(IC1613, 24) - 1)).toBeLessThan(0.05)
    const light = own.reduce((a, s) => a + 10 ** (-0.4 * s.vmag), 0) / 10 ** (-0.4 * totalV(IC1613))
    // The few brightest stars make this lumpy: agreement to several per cent.
    expect(light + lightFainterThan(IC1613, 24)).toBeGreaterThan(0.9)
    expect(light + lightFainterThan(IC1613, 24)).toBeLessThan(1.1)
  })
})
