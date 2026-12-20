import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { instrument as starter } from '../../content/instruments/starter-camera'
import { ASTEROID, UNIVERSE_DEFAULTS } from '../asteroid'
import { ARCSEC, DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'
import { apparentDirection } from '../sky/apparent'
import { createSkyModel } from '../sky/model'
import { FILTER_V, photonRate } from '../sky/photometry'
import { countsBrighterThan, latitudeFactor, totalCellSolidAngle } from '../sky/synthetic'
import type { Job } from '../world'
import { loadCatalog } from '../../testing/catalog'
import { besselJ1 } from './bessel'
import { collectingArea, pixelScaleArcsec, type Instrument } from './instrument'
import { airy, buildPsf } from './psf'
import { synthesize } from './synthesize'

describe('Bessel J1 and the Airy pattern', () => {
  it('matches tabulated values', () => {
    expect(besselJ1(1)).toBeCloseTo(0.4400505857, 6)
    expect(besselJ1(5)).toBeCloseTo(-0.3275791376, 6)
    expect(Math.abs(besselJ1(3.8317059702))).toBeLessThan(1e-6)
  })

  it('has its first dark ring at 1.22 λ/D', () => {
    expect(airy((1.2197 * 550e-9) / 0.1, 0.1, 550e-9)).toBeLessThan(1e-6)
  })
})

describe('PSF', () => {
  const sharp: Instrument = { ...starter, opticalBlur: 0, pointingJitter: 0, focalLength: 2, detector: { ...starter.detector, pixelSize: 2e-6 } }

  it('a diffraction-limited PSF has FWHM ≈ 1.03 λ/D', () => {
    const psf = buildPsf(sharp)
    const expected = (1.03 * 551e-9) / sharp.aperture / ARCSEC
    expect(psf.fwhm).toBeGreaterThan(expected * 0.93)
    expect(psf.fwhm).toBeLessThan(expected * 1.07)
  })

  it('every stamp sums to 1', () => {
    for (const psf of [buildPsf(sharp), buildPsf(starter)]) {
      for (const s of psf.stamps) expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5)
    }
  })
})

describe('photometry and star counts', () => {
  it('V = 0 gives about 8.8e9 photons s⁻¹ m⁻²', () => {
    expect(photonRate(0, FILTER_V) / 8.8e9).toBeGreaterThan(0.97)
    expect(photonRate(0, FILTER_V) / 8.8e9).toBeLessThan(1.03)
  })

  it('cells tile the sphere and the latitude factor averages to 1', () => {
    expect(totalCellSolidAngle()).toBeCloseTo(4 * Math.PI, 6)
    let s = 0
    const n = 20000
    for (let i = 0; i < n; i++) {
      const b = Math.asin(-1 + (2 * (i + 0.5)) / n) // uniform on the sphere
      s += latitudeFactor(b)
    }
    expect(s / n).toBeCloseTo(1, 2)
    expect(countsBrighterThan(12) * 41253 / 2.3e6).toBeCloseTo(1, 1)
  })

  it('simulated stars are deterministic and about as many as the counts say', () => {
    const sky = createSkyModel(loadCatalog(), 'test-seed')
    const q = { ra: 0.5, dec: 1.2, radius: 2 * DEG, magLimit: 12 }
    const a = sky.stars(q)
    const b = createSkyModel(loadCatalog(), 'test-seed').stars(q)
    expect(a.map(s => s.id)).toEqual(b.map(s => s.id))
    const area = 2 * Math.PI * (1 - Math.cos(2 * DEG)) * (180 / Math.PI) ** 2
    const n = a.filter(s => s.source === 'simulated').length
    // within a factor of a few of the all-sky average (latitude varies it)
    expect(n).toBeGreaterThan(0.1 * countsBrighterThan(12) * area)
    expect(n).toBeLessThan(10 * countsBrighterThan(12) * area)
  })
})

describe('parallax', () => {
  it('a star at 10 pc moves 0.1″ per AU of baseline perpendicular to it', () => {
    const toward = apparentDirection(0, 0, 0, 0, 100, 2451545, new Vector3(0, 0, 0))
    const moved = apparentDirection(0, 0, 0, 0, 100, 2451545, new Vector3(0, 1, 0))
    const angle = Math.acos(Math.min(1, toward.dot(moved))) / ARCSEC
    expect(angle).toBeCloseTo(0.1, 4)
  })
})

describe('image synthesis', () => {
  const sky = createSkyModel(loadCatalog(), UNIVERSE_DEFAULTS.seed)
  const job = (id: string, frame: Job['request']['frame'], exposure: number, ra = 83.8, dec = -5.4): Job => ({
    id, kind: 'observation', owner: 'p', structureId: 's', startTick: 0, endTick: 1,
    request: { frame, exposure, ra, dec, rotation: 0 },
  })
  const run = (j: Job) => synthesize({
    universe: UNIVERSE_DEFAULTS, body: ASTEROID, structureId: 's', job: j, instrument: starter, sky,
  })

  it('a bias frame is the bias level with read noise', () => {
    const { image } = run(job('b1', 'bias', 0))
    const px = image.pixels
    const mean = px.reduce((a, b) => a + b, 0) / px.length
    const sd = Math.sqrt(px.reduce((a, b) => a + (b - mean) ** 2, 0) / px.length)
    expect(mean).toBeGreaterThan(starter.detector.bias - 5)
    expect(mean).toBeLessThan(starter.detector.bias + 5)
    // read noise plus the fixed column pattern (2 ADU rms)
    const expected = Math.hypot(starter.detector.readNoise / starter.detector.gain, 2)
    expect(sd).toBeGreaterThan(expected * 0.85)
    expect(sd).toBeLessThan(expected * 1.15)
  })

  it('is deterministic per job and differs between jobs', () => {
    const a = run(job('same', 'science', 5)).image.pixels
    const b = run(job('same', 'science', 5)).image.pixels
    const c = run(job('other', 'science', 5)).image.pixels
    expect(a).toEqual(b)
    expect(a).not.toEqual(c)
  })

  it('puts the expected number of electrons into an isolated star', () => {
    // Orion's belt region: plenty of catalog stars.
    const result = run(job('phot', 'science', 2))
    const { image, truth } = result
    const w = image.width
    const gain = starter.detector.gain
    // Bright, unsaturated, away from the edges and from other bright stars.
    const candidates = truth.stars.filter(s => s.electrons > 2e4 && s.electrons < 2e5
      && s.x > 20 && s.y > 20 && s.x < w - 20 && s.y < image.height - 20
      && !truth.stars.some(o => o !== s && o.electrons > 0.01 * s.electrons && Math.hypot(o.x - s.x, o.y - s.y) < 8))
    expect(candidates.length).toBeGreaterThan(0)
    const s = candidates[0]
    let sum = 0, n = 0, bgSum = 0, bgN = 0
    for (let y = Math.round(s.y) - 10; y <= Math.round(s.y) + 10; y++) {
      for (let x = Math.round(s.x) - 10; x <= Math.round(s.x) + 10; x++) {
        const r = Math.hypot(x - s.x, y - s.y)
        const v = image.pixels[y * w + x]
        if (r < 4) { sum += v; n++ } else if (r > 6 && r < 10) { bgSum += v; bgN++ }
      }
    }
    const measured = (sum - n * (bgSum / bgN)) * gain
    // The flat field (vignetting, PRNU) scales the light; correct it with the radius.
    const cx = (w - 1) / 2
    const r2 = ((s.x - cx) ** 2 + (s.y - cx) ** 2) / (2 * cx * cx)
    const expected = s.electrons * (1 - starter.detector.vignetting * r2)
    expect(measured / expected).toBeGreaterThan(0.9)
    expect(measured / expected).toBeLessThan(1.1)
  })

  it('reports the requested pointing, not the true one', () => {
    const { image, truth } = run(job('point', 'science', 1))
    expect(image.header.pointing.ra).toBe(83.8)
    const off = Math.acos(radecToVector(83.8 * DEG, -5.4 * DEG).dot(radecToVector(truth.ra * DEG, truth.dec * DEG))) / DEG
    expect(off).toBeGreaterThan(0)
    expect(off).toBeLessThan(5 * starter.pointingError)
  })

  it('has the designed pixel scale and collecting area', () => {
    expect(pixelScaleArcsec(starter)).toBeCloseTo(24.75, 1)
    expect(collectingArea(starter)).toBeCloseTo(4.909e-4, 6)
  })
})
