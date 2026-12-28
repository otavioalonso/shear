import { describe, it, expect } from 'vitest'
import { instrument as mosaic } from '../../content/instruments/mosaic'
import { addGalaxy, galaxyBlur, stretchableVariance } from '../optics/galaxy'
import { fieldReach, imageShapeAt, pixelScaleArcsec, withFilter } from '../optics/instrument'
import { addPsf, buildPsf } from '../optics/psf'
import { seedRandom } from '../random'
import { distort } from '../sky/lensing'
import { STAMP, measure, responseOf, viewOf, weightsFor } from './shapes'
import { drawSheared, shearBias, starSpectrum } from './shearsim'

const inst = withFilter(mosaic, 'i'), pixel = pixelScaleArcsec(inst), c = STAMP / 2
const weights = weightsFor([0, pixel, -pixel, 0], 0.85)
const disc = { id: '', ra: 0, dec: 0, imag: 0, vmag: 0, redshift: 1, type: 0, discScale: 0.4, bulge: 0, bulgeRadius: 0.1, e1: 0, e2: 0 }

describe('the star image', () => {
  const moments = (x: number, y: number) => {
    const n = 25, img = new Float64Array(n * n), psf = buildPsf(inst)
    addPsf(psf, img, n, n, 12, 12, 1, imageShapeAt(inst, x, y))
    let xx = 0, yy = 0, xy = 0, sum = 0
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const v = img[j * n + i]; sum += v; xx += v * (i - 12) ** 2; yy += v * (j - 12) ** 2; xy += v * (i - 12) * (j - 12) }
    return { sum, e1: (xx - yy) / (xx + yy), e2: (2 * xy) / (xx + yy), variance: (xx + yy) / 2 / sum }
  }
  it('is round in the middle and stretched by the camera\'s astigmatism at the edge', () => {
    const r = fieldReach(inst), middle = moments(0, 0), side = moments(r, 0), corner = moments(r / Math.SQRT2, r / Math.SQRT2)
    expect(Math.hypot(middle.e1, middle.e2)).toBeLessThan(1e-9)
    // Of the whole variance only the lenses' and the jitter's part is stretched.
    const expected = (mosaic.imageShape!.astigmatism * stretchableVariance(inst)) / middle.variance
    expect(expected).toBeGreaterThan(0.06)
    expect(side.e1 / expected).toBeCloseTo(1, 1)
    expect(corner.e2 / expected).toBeCloseTo(1, 1)
    expect(corner.e1).toBeCloseTo(0, 6)
    expect(side.sum).toBeCloseTo(middle.sum, 6)
  })
  it('blurs galaxies exactly as it blurs stars', () => {
    // A galaxy far smaller than a pixel must look like a star.
    const point = { ...disc, discScale: 1e-6 }, stamp = new Float64Array(STAMP * STAMP)
    addGalaxy(stamp, STAMP, STAMP, point, c, c, 1e8, pixel, 0, galaxyBlur(inst), [0, 0], stretchableVariance(inst))
    const s = measure([viewOf(stamp, c, c, starSpectrum(inst, [0, 0]), weights, 1, 1)])!
    expect(Math.abs(s[0].size)).toBeLessThan(0.003)
  })
})

describe('metacalibration', () => {
  const see = (g: typeof disc, star: [number, number], x = c + 0.3, y = c - 0.2) => {
    const stamp = new Float64Array(STAMP * STAMP)
    addGalaxy(stamp, STAMP, STAMP, g, x, y, 1e8, pixel, 0, galaxyBlur(inst), star, stretchableVariance(inst))
    return measure([viewOf(stamp, x, y, starSpectrum(inst, star), weights, 1, 1)])!
  }
  it('knows by itself how a shape answers to a real shear', () => {
    for (const discScale of [0.2, 0.4, 0.8]) {
      const g = { ...disc, discScale }, plus = see(distort(g, 0.01, 0, 1), [0, 0])[0].e1, minus = see(distort(g, -0.01, 0, 1), [0, 0])[0].e1
      expect((plus - minus) / 0.02 / responseOf(see(g, [0, 0]))[0]).toBeCloseTo(1, 2)
    }
  })
  it('takes the star image\'s stretch out: a round galaxy stays round', () => {
    const s = see(disc, [0.08, 0.04])[0]
    expect(Math.hypot(s.e1, s.e2)).toBeLessThan(5e-4)
  })
  it('gives back the shear of faint, noisy galaxies to a per cent', () => {
    // S/N 15 and up, as in a 300 s exposure; without the response it would be 40 % too small.
    const zeroElectrons = 1.25e13, noise = 45
    const b = shearBias(drawSheared({ instrument: inst, zeroElectrons, noise, bright: 20, faint: 23.6, weight: 0.85, shear: 0.02, count: 4000 }, seedRandom('shapes')), 0.02, { snr: 15, size: 0.2 })
    expect(b.mError).toBeLessThan(0.007)
    expect(Math.abs(b.m)).toBeLessThan(0.01 + 2 * b.mError)
    expect(b.response).toBeLessThan(0.75)
  }, 60_000)
})
