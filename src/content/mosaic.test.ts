import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ARCSEC, DEG } from '../sim/astro/constants'
import { radecToVector } from '../sim/astro/frames'
import { ASTEROID, UNIVERSE_DEFAULTS } from '../sim/asteroid'
import { chipPointing, fieldWidth, withFilter } from '../sim/optics/instrument'
import { synthesize } from '../sim/optics/synthesize'
import type { Image } from '../sim/pipeline/image'
import { median, robustStats } from '../sim/pipeline/imageops'
import { runStage } from '../sim/pipeline/stage'
import { galaxyMagnitude } from '../sim/sky/galaxies'
import { starColour } from '../sim/sky/photometry'
import { DEEP, colourCatalog, mosaicExposure, mosaicJob, smallMosaic, stageContext, testSky } from '../testing/fixtures'
import { calibrateMosaic, combineSplits, mosaicPicture } from './mosaic'
import { FLAT_STEP, abMagnitude, type ColourImage, type PhotometricRedshifts } from './products'
import { instruments, stages } from './registry'

const meta = { createdBy: 'p', createdTick: 0 }
const sky = testSky()
const site = { universe: UNIVERSE_DEFAULTS, body: ASTEROID, sky }

/** Nearest of `there` to each direction, if within 0.6″. */
function nearest(here: Vector3[], there: Vector3[]) {
  return here.map(v => {
    let best = -1, d = 0.6 * ARCSEC
    there.forEach((u, k) => { const r = u.distanceTo(v); if (r < d) { d = r; best = k } })
    return best
  })
}

describe('the mosaic camera', () => {
  const m = instruments.get('mosaic')!
  it('sees a field as wide as the full Moon (31′)', () => {
    expect(fieldWidth(m)).toBeGreaterThan(28)
    expect(fieldWidth(m)).toBeLessThan(31)
  })
  it('has each chip looking where it sits', () => {
    const p = { ra: 40, dec: 60, rotation: 0 }
    const a = chipPointing(m, p, 0), b = chipPointing(m, p, 1)
    const sep = radecToVector(a.ra * DEG, a.dec * DEG).angleTo(radecToVector(b.ra * DEG, b.dec * DEG)) / ARCSEC
    expect(sep).toBeCloseTo((2048 + 42) * (24e-6 / 11.8) / ARCSEC, 0)
  })
  it('does not move between the filters of one sequence', () => {
    const inst = smallMosaic()
    const at = (f: string, id = 'one') => {
      const job = mosaicJob(id, 'science', f, 1)
      const { ra, dec, rotation } = synthesize({ ...site, structureId: 'scope', job, instrument: withFilter(inst, f), chip: 0 }).truth
      return { ra, dec, rotation }
    }
    expect(at('g')).toEqual(at('z'))
    expect(at('g')).not.toEqual(at('g', 'two'))
  }, 30_000)
})

describe('a split exposure', () => {
  const header = { gain: 2, readNoise: 4, saturation: 60000, exposure: 40 } as Image['header']
  const part = (...pixels: number[]): Image => ({ width: pixels.length, height: 1, unit: 'ADU', pixels: Float32Array.from(pixels), header })
  const bias = new Float32Array(5).fill(1000)
  it('keeps the stars and drops cosmic rays, even two at one place', () => {
    //                          sky    star   one hit  two hits  full
    const out = combineSplits([part(1100, 21000, 1100, 1100, 60000), part(1105, 21100, 4000, 3000, 60000), part(1095, 20900, 1100, 9000, 60000)], bias)
    expect(out.pixels[0]).toBeCloseTo(1000 + 300, 0)
    expect(out.pixels[1]).toBeCloseTo(1000 + 60000, 0)
    expect(out.pixels[2]).toBeCloseTo(1000 + 300, 0)
    expect(out.pixels[3]).toBeCloseTo(1000 + 300, 0)
    expect(out.pixels[4]).toBeGreaterThanOrEqual(out.header.saturation)
    expect(out.header.exposure).toBe(120)
    expect(out.header.readNoise).toBeCloseTo(4 * Math.sqrt(3), 9)
  })
})

describe('its calibration set', () => {
  it('finds how each pixel responds', () => {
    const inst = { ...smallMosaic(), chips: [{ x: 533, y: 0 }], detector: { ...smallMosaic().detector, nx: 512, ny: 512, vignetting: 0 } }
    const p = calibrateMosaic({ ...site, instrument: inst, job: mosaicJob('cal', 'calibration', 'r', 5) }, meta)
    expect(p.qa!.passed).toBe(true)
    const flat = Float32Array.from(p.data.chips[0].flat, v => v * FLAT_STEP)
    // The chip's own pattern, σ = 1 %, plus the photons of five flats: median of 5 × 57000 e⁻, 0.22 %.
    const { sigma } = robustStats(flat)
    expect(sigma).toBeGreaterThan(0.0095)
    expect(sigma).toBeLessThan(0.0112)
    // Another set, another day: the same pattern but for that noise.
    const q = calibrateMosaic({ ...site, instrument: inst, job: mosaicJob('cal2', 'calibration', 'r', 5) }, meta)
    const diff = Float32Array.from(q.data.chips[0].flat, (v, k) => v * FLAT_STEP - flat[k])
    expect(robustStats(diff).sigma).toBeLessThan(0.0045)
    expect(median(p.data.chips[0].bias)).toBeCloseTo(inst.detector.bias, -1)
  }, 60_000)
})

describe('a reduced exposure', () => {
  it('gives stars their magnitudes in each filter, and their places', () => {
    const stars = sky.reference({ ra: DEEP.ra * DEG, dec: DEEP.dec * DEG, radius: 0.12 * DEG, magLimit: 20 })
    for (const f of ['g', 'z']) {
      const { sources: s, chips } = mosaicExposure(f).data
      expect(chips).toHaveLength(2)
      const good = [...s.flags.keys()].filter(k => !s.flags[k] && s.flux[k] > 200 * s.fluxErr[k])
      const at = nearest(stars.map(t => radecToVector(t.ra, t.dec)), good.map(k => radecToVector(s.ra[k] * DEG, s.dec[k] * DEG)))
      const off = stars.flatMap((t, i) => (at[i] < 0 ? [] : [abMagnitude(s.flux[good[at[i]]]) - t.vmag - starColour(t.bv, f)]))
      expect(off.length).toBeGreaterThan(15)
      expect(Math.abs(median(off))).toBeLessThan(0.01)
      expect(1.48 * median(off.map(Math.abs))).toBeLessThan(0.03)
      for (const c of chips) expect(c.astrometricRms).toBeLessThan(0.05)
    }
  }, 120_000)
  it('shows its chips side by side with the gap between them', () => {
    const p = mosaicPicture(mosaicExposure('i').data)
    expect(p.width).toBe((2 * 533 + 1024) / 2)
    expect(p.height).toBe(512)
    expect(p.pixels[256 * p.width + 100]).not.toBeNaN()
    expect(p.pixels[256 * p.width + Math.round(p.width / 2)]).toBeNaN()
  }, 60_000)
})

describe('colours', () => {
  it('put stars on the line that measured spectra give, and tell them from galaxies', () => {
    const cat = colourCatalog()
    expect(cat.qa!.passed).toBe(true)
    const { ra, dec, star, flux } = cat.data
    const i = cat.data.filters.indexOf('i')
    const bright = [...star.keys()].filter(k => abMagnitude(flux[i][k]) < 21.5 && !cat.data.flags[k])
    const here = bright.map(k => radecToVector(ra[k] * DEG, dec[k] * DEG))
    const q = { ra: DEEP.ra * DEG, dec: DEEP.dec * DEG, radius: 0.15 * DEG }
    const isGalaxy = nearest(here, sky.galaxies({ ...q, magLimit: 22, filter: 'i' }).map(g => radecToVector(g.ra, g.dec)))
    const called = (s: number) => bright.filter((_, j) => star[bright[j]] === s)
    // Of what was called a star, few are galaxies; the other way round, a star blended with something may look wide.
    const wrong = bright.filter((k, j) => star[k] && isGalaxy[j] >= 0).length
    expect(called(1).length).toBeGreaterThan(50)
    expect(called(0).length).toBeGreaterThan(50)
    expect(wrong / called(1).length).toBeLessThan(0.1)
  }, 120_000)
})

describe('photometric redshifts', () => {
  it('agree with the true ones', () => {
    const cat = colourCatalog()
    const out = runStage(stages.get('photo-z')!, { catalog: [cat] }, { limit: 22.5 }, stageContext(), meta).products[0].data as PhotometricRedshifts
    const galaxies = sky.galaxies({ ra: DEEP.ra * DEG, dec: DEEP.dec * DEG, radius: 0.15 * DEG, magLimit: 23, filter: 'i' })
    const at = nearest([...out.index].map(k => radecToVector(cat.data.ra[k] * DEG, cat.data.dec[k] * DEG)), galaxies.map(g => radecToVector(g.ra, g.dec)))
    const dz: number[] = []
    let inside = 0
    at.forEach((g, k) => {
      if (g < 0) return
      const z = galaxies[g].redshift
      dz.push((out.redshift[k] - z) / (1 + z))
      if (z >= out.low[k] - 0.02 && z <= out.high[k] + 0.02) inside++
    })
    expect(dz.length).toBeGreaterThan(100)
    // Four filters, no u or infrared: about 0.05 (1 + z), as for the SDSS and DES.
    expect(Math.abs(median(dz))).toBeLessThan(0.02)
    expect(1.4826 * median(dz.map(Math.abs))).toBeLessThan(0.08)
    // The 68 % intervals are honest, within what blends and the templates' mixing allow.
    expect(inside / dz.length).toBeGreaterThan(0.55)
    expect(inside / dz.length).toBeLessThan(0.95)
    // The histogram counts every galaxy once.
    expect(out.nz.reduce((a, b) => a + b, 0)).toBeCloseTo(out.index.length, -1)
  }, 120_000)
})

describe('a colour picture', () => {
  it('has north up, east left, and red things red', () => {
    const p = runStage(stages.get('colour-image')!, { exposures: ['g', 'r', 'i'].map(f => mosaicExposure(f)) }, {}, stageContext(), meta).products[0]
    const im = p.data as ColourImage
    const cat = colourCatalog().data
    const f = (b: string) => cat.flux[cat.filters.indexOf(b)]
    const cosDec = Math.cos(im.dec * DEG)
    const n: Record<string, number[]> = { red: [], blue: [] }
    for (let k = 0; k < cat.ra.length; k++) {
      const i = abMagnitude(f('i')[k])
      if (cat.flags[k] || i < 18 || i > 20.5) continue
      const x = Math.round((im.width - 1) / 2 - ((cat.ra[k] - im.ra) * cosDec * 3600) / im.pixelScale)
      const y = Math.round((im.height - 1) / 2 + ((cat.dec[k] - im.dec) * 3600) / im.pixelScale)
      const q = 3 * (y * im.width + x)
      // Something bright is where the catalog says.
      expect(Math.max(im.rgb[q], im.rgb[q + 1], im.rgb[q + 2])).toBeGreaterThan(60)
      const gi = abMagnitude(f('g')[k]) - i
      if (gi > 2) n.red.push(im.rgb[q] - im.rgb[q + 2])
      if (gi < 0.6) n.blue.push(im.rgb[q] - im.rgb[q + 2])
    }
    expect(n.red.length).toBeGreaterThan(5)
    expect(median(n.red)).toBeGreaterThan(50)
    if (n.blue.length) expect(median(n.blue)).toBeLessThan(median(n.red))
  }, 60_000)
})

describe('galaxy templates', () => {
  it('give an elliptical at rest its published colours (Fukugita et al. 1995: g − r 0.77, r − i 0.39)', () => {
    const e = { type: 0, redshift: 0, imag: 18 } as Parameters<typeof galaxyMagnitude>[0]
    expect(galaxyMagnitude(e, 'g') - galaxyMagnitude(e, 'r')).toBeCloseTo(0.77, 1)
    expect(Math.abs(galaxyMagnitude(e, 'r') - galaxyMagnitude(e, 'i') - 0.39)).toBeLessThan(0.05)
  })
})
