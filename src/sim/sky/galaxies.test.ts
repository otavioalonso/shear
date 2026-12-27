import { describe, it, expect } from 'vitest'
import { DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'
import { addGalaxy, HALF_LIGHT } from '../optics/galaxy'
import { cellsInCone } from './cells'
import { discEllipticity, galaxiesBrighterThan, galaxiesInCone, type SkyGalaxy } from './galaxies'
import { galaxyColour } from './photometry'
import { countsBrighterThan, DEEP_DEPTH, deepLatitudeFactor, deepStarsInCone } from './synthetic'

const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]
const centre = radecToVector(3.4, 0.5)
const area = (r: number) => 2 * Math.PI * (1 - Math.cos(r)) // sr
const radius = 0.5 * DEG
const all = galaxiesInCone('test', centre, radius, 99)

describe('deep-sky cells', () => {
  it('tile the sphere', () => {
    const cells = cellsInCone(radecToVector(0, 0), Math.PI, 3)
    expect(cells).toHaveLength(6 * 64)
    expect(cells.reduce((a, c) => a + c.solidAngle, 0)).toBeCloseTo(4 * Math.PI, 9)
  })
  it('hold the same objects from wherever they are looked at', () => {
    const r = 0.1 * DEG
    const near = galaxiesInCone('test', radecToVector(3.4, 0.5 + 0.0005), r, 24).filter(g => radecToVector(g.ra, g.dec).angleTo(centre) < r)
    const here = galaxiesInCone('test', centre, r, 24)
    const ids = new Set(here.map(g => g.id))
    expect(near.length).toBeGreaterThan(100)
    expect(near.every(g => ids.has(g.id))).toBe(true)
  })
})

describe('simulated galaxies', () => {
  it('are as many as deep surveys count: 46 per arcmin² to i = 25, 92 per deg² in the SDSS main sample', () => {
    expect(galaxiesBrighterThan(25)).toBeCloseTo(46, 9)
    expect(galaxiesBrighterThan(17.4) * 3600).toBeCloseTo(92, 6)
    const arcmin2 = area(radius) / (DEG / 60) ** 2
    for (const i of [22, 24, 25]) {
      const n = all.filter(g => g.imag < i).length
      const expected = galaxiesBrighterThan(i) * arcmin2
      expect(Math.abs(n - expected)).toBeLessThan(4 * Math.sqrt(expected))
    }
  })

  it('lie at the redshifts of the LSST Science Book: mean 3 z₀ (0.85 at i = 24.5)', () => {
    const z = all.filter(g => g.imag > 24.3 && g.imag < 24.7).map(g => g.redshift)
    expect(z.reduce((a, b) => a + b, 0) / z.length / (3 * (0.0417 * 24.5 - 0.744))).toBeCloseTo(1, 1)
  })

  it('have the sizes of Miller et al. 2013: median scale length 0.32″ at i = 23', () => {
    expect(median(all.filter(g => g.imag > 22.8 && g.imag < 23.2).map(g => g.discScale))).toBeCloseTo(Math.exp(-1.145), 1)
    expect(median(all.filter(g => g.imag > 22.8 && g.imag < 23.2).map(g => g.discScale)) / Math.exp(-1.145)).toBeCloseTo(1, 1)
  })

  it('have shapes of the published distribution, pointing every way', () => {
    // The mean |e| of the disc distribution, integrated.
    let s0 = 0, s1 = 0
    for (let e = 0.0005; e < 0.804; e += 0.001) { s0 += discEllipticity(e); s1 += e * discEllipticity(e) }
    const discs = all.filter(g => g.bulge < 1)
    const mean = (f: (g: SkyGalaxy) => number) => discs.reduce((a, g) => a + f(g), 0) / discs.length
    expect(Math.abs(mean(g => Math.hypot(g.e1, g.e2)) - s1 / s0)).toBeLessThan(0.005)
    // No shear yet: the mean ellipticity is zero, within the noise that lensing surveys fight.
    const rms = Math.sqrt(mean(g => g.e1 ** 2))
    expect(Math.abs(mean(g => g.e1))).toBeLessThan(4 * rms / Math.sqrt(discs.length))
    expect(Math.abs(mean(g => g.e2))).toBeLessThan(4 * rms / Math.sqrt(discs.length))
    expect(rms).toBeGreaterThan(0.2) // about 0.26 per component, as measured
    expect(rms).toBeLessThan(0.32)
  })

  it('redden with redshift, ellipticals most', () => {
    const colour = (type: number, redshift: number) => galaxyColour(type, redshift, 'V')
    expect(colour(0, 0)).toBeGreaterThan(colour(3, 0))
    expect(colour(0, 0.5)).toBeGreaterThan(colour(0, 0) + 0.5)
  })
})

describe('a galaxy on the detector', () => {
  const g: SkyGalaxy = { id: 'g', ra: 0, dec: 0, imag: 20, vmag: 20, redshift: 0, type: 2, discScale: 5, bulge: 0, bulgeRadius: 1, e1: 0.3, e2: 0 }
  const n = 401, c = 200
  const draw = (over: Partial<SkyGalaxy>, rotation = 0, blur = 0.1) => {
    const img = new Float64Array(n * n)
    addGalaxy(img, n, n, { ...g, ...over }, c, c, 1e6, 1, rotation, blur)
    return img
  }
  const moments = (img: Float64Array) => {
    let s = 0, xx = 0, yy = 0, xy = 0
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const v = img[j * n + i]
      s += v; xx += v * (i - c) ** 2; yy += v * (j - c) ** 2; xy += v * (i - c) * (j - c)
    }
    return { s, xx: xx / s, yy: yy / s, xy: xy / s }
  }

  it('keeps all its light, half of it within the half-light radius', () => {
    const img = draw({ e1: 0 })
    let inside = 0
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (Math.hypot(i - c, j - c) < 5 * HALF_LIGHT) inside += img[j * n + i]
    expect(moments(img).s / 1e6).toBeCloseTo(1, 2)
    expect(inside / 1e6).toBeCloseTo(0.5, 1)
  })

  it('has its shape and position angle: north up, east left, turned by the rotator', () => {
    // e = (a − b)/(a + b) = 0.3 along north–south: a² − b² over a² + b² is 2e/(1 + e²).
    const m = moments(draw({}))
    expect((m.yy - m.xx) / (m.yy + m.xx)).toBeCloseTo((2 * 0.3) / (1 + 0.09), 1)
    expect(Math.abs(m.xy) / m.yy).toBeLessThan(1e-6)
    // Position angle 45°, north through east (left): long from the lower right to the upper left.
    expect(moments(draw({ e1: 0, e2: 0.3 })).xy).toBeLessThan(0)
    // With the detector turned 45° the same way, it stands upright again.
    const turned = moments(draw({ e1: 0, e2: 0.3 }, 45))
    expect(turned.yy / m.yy).toBeCloseTo(1, 6)
    expect(turned.xx / m.xx).toBeCloseTo(1, 6)
  })
})

describe('faint stars', () => {
  it('number Gaia\'s 1.8 billion at its limit, and 2,000 per deg² to V = 20 at the galactic pole', () => {
    expect((countsBrighterThan(21.7) * 41253) / 1.81e9).toBeCloseTo(1, 0)
    expect(countsBrighterThan(20) * deepLatitudeFactor(Math.PI / 2)).toBeGreaterThan(1500)
    expect(countsBrighterThan(20) * deepLatitudeFactor(Math.PI / 2)).toBeLessThan(2600)
    let s = 0
    for (let i = 0; i < 20000; i++) s += deepLatitudeFactor(Math.asin(-1 + (2 * (i + 0.5)) / 20000))
    expect(s / 20000).toBeCloseTo(1, 2)
  })

  it('are drawn in those numbers', () => {
    const pole = radecToVector(192.86 * DEG, 27.13 * DEG), r = 0.5 * DEG
    const deg2 = area(r) / DEG ** 2
    const stars = deepStarsInCone('test', pole, r, DEEP_DEPTH)
    const n = stars.filter(s => s.vmag < 20).length
    const expected = (countsBrighterThan(20) - countsBrighterThan(15)) * deepLatitudeFactor(Math.PI / 2) * deg2
    expect(Math.abs(n - expected)).toBeLessThan(4 * Math.sqrt(expected) + 0.03 * expected)
    expect(Math.min(...stars.map(s => s.vmag))).toBeGreaterThanOrEqual(15)
  })
})
