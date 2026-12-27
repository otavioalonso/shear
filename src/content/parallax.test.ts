import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { UNIVERSE_DEFAULTS } from '../sim/asteroid'
import { HOME, HOME_PARAMS } from '../sim/home'
import { ARCSEC, DEG } from '../sim/astro/constants'
import { radecToVector } from '../sim/astro/frames'
import { synthesize } from '../sim/optics/synthesize'
import { MASK } from '../sim/pipeline/image'
import { runStage } from '../sim/pipeline/stage'
import { createMemoryStore } from '../sim/pipeline/store'
import { stepsDone } from '../sim/progress/campaign'
import { apparentDirection } from '../sim/sky/apparent'
import { tangentPlane, toStandard } from '../sim/sky/projection'
import { createWorld } from '../sim/world'
import { stageContext, testSky } from '../testing/fixtures'
import { DX_CANCRI, parallaxData } from '../testing/parallax-fixtures'
import { campaigns, stages } from './registry'
import type { AstrometricCatalog, ParallaxSolution } from './products'
import { parallaxFactors } from './stages/parallax'

const TARGET = 'DX Cancri'
const sky = testSky()
const meta = { createdBy: 'p', createdTick: 0 }
const run = (id: string, inputs: Parameters<typeof runStage>[1], params = {}) =>
  runStage(stages.get(id)!, inputs, params, stageContext(), meta)

describe('parallax factors', () => {
  it('match the displacement the simulated sky applies', () => {
    // A star 10 pc away, seen from an orbit of 2.7 AU: the shift that
    // apparentDirection (image synthesis) produces, projected on east and
    // north, is ϖ times the parallax factors, to first order in ϖ.
    const ra = 103.08, dec = -5.17, plx = 100
    const tp = tangentPlane(ra, dec)
    const far = toStandard(tp, apparentDirection(ra * DEG, dec * DEG, 0, 0, 0, 2451545, null))!
    for (const obs of [[2.1, -1.5, -0.9], [-1.2, 2.3, 0.7], [0.3, 0.2, -2.6]]) {
      const near = toStandard(tp, apparentDirection(ra * DEG, dec * DEG, 0, 0, plx, 2451545, new Vector3(...obs)))!
      const [pa, pd] = parallaxFactors(ra, dec, obs)
      expect((near[0] - far[0]) / ARCSEC * 1000).toBeCloseTo(plx * pa, 2)
      expect((near[1] - far[1]) / ARCSEC * 1000).toBeCloseTo(plx * pd, 2)
    }
  })
})

describe('parallax of DX Cancri, end to end', () => {
  const data = parallaxData(DX_CANCRI)
  const result = run('parallax', { catalogs: data.astrometry })
  const solution = result.products[0].data as ParallaxSolution
  const fitted = solution.stars.find(s => s.id === TARGET)!
  const catalogs = data.astrometry.map(p => p.data as AstrometricCatalog)

  // The truth the images were made from.
  const fieldRadius = 0.5 * Math.SQRT2 * data.instrument.detector.nx * catalogs[0].header.pixelScale * ARCSEC
  const field = sky.stars({ ra: DX_CANCRI.ra * DEG, dec: DX_CANCRI.dec * DEG, radius: fieldRadius, magLimit: 23 })
  const truth = field.find(s => s.id === TARGET)!
  // The reference frame is the background stars, whose mean motion the plate
  // solutions absorb: relative parallax = true − mean background parallax.
  const background = field.filter(s => s.source === 'simulated' && s.vmag < 21)
  const mean = (f: (s: typeof background[number]) => number) => background.reduce((a, s) => a + f(s), 0) / background.length

  it('uses frames a real observer could take: the target is always over 30° from the Sun', () => {
    const target = radecToVector(DX_CANCRI.ra * DEG, DX_CANCRI.dec * DEG)
    for (const c of catalogs) {
      const sun = new Vector3(...c.header.observerAU).negate().normalize()
      expect(Math.acos(sun.dot(target)) / DEG).toBeGreaterThan(30)
    }
    expect(solution.frames).toHaveLength(8)
  })

  it('finds the target, unsaturated, in every frame', () => {
    for (const [k, p] of data.astrometry.entries()) {
      expect(p.qa?.passed, JSON.stringify(p.qa?.diagnostics)).toBe(true)
      const i = catalogs[k].known.indexOf(TARGET)
      expect(i).toBeGreaterThanOrEqual(0)
      expect(catalogs[k].flags[i] & MASK.SATURATED).toBe(0)
    }
  })

  it('measures star positions to their errors', () => {
    // Normalised deviations from the true pixel positions of every isolated,
    // clean star with S/N ≥ 20, in four frames. The expected variance is the
    // stated (photon-noise) error: the synthesis draws each star exactly in place.
    const pulls: number[] = [], dev: number[] = []
    for (let k = 0; k < 4; k++) {
      const t = synthesize({
        universe: UNIVERSE_DEFAULTS, body: HOME, structureId: data.structureId, job: data.jobs[k],
        instrument: data.instrument, sky,
      }).truth
      const c = catalogs[k]
      // North, from the stars: to 0.01°, where the mount's own error is 0.3°.
      expect(Math.abs(c.rotation! - t.rotation)).toBeLessThan(0.01)
      const { nx } = data.instrument.detector
      for (const s of t.stars) {
        // A cosmic ray right under a star shifts it and cannot be told from it in one frame.
        let hit = false
        for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
          if ((t.mask[(Math.round(s.y) + dy) * nx + Math.round(s.x) + dx] ?? 0) & MASK.COSMIC) hit = true
        }
        if (hit) continue
        if ([...t.stars, ...t.galaxies].some(o => o !== s && o.electrons > 0.003 * s.electrons && Math.hypot(o.x - s.x, o.y - s.y) < 12)) continue
        let best = -1, bd = 1
        for (let i = 0; i < c.x.length; i++) {
          const d = Math.hypot(c.x[i] - s.x, c.y[i] - s.y)
          if (d < bd) { bd = d; best = i }
        }
        if (best < 0 || c.snr[best] < 20 || c.flags[best]) continue
        dev.push(c.x[best] - s.x, c.y[best] - s.y)
        pulls.push((c.x[best] - s.x) / c.xErr[best],
          (c.y[best] - s.y) / c.yErr[best])
      }
    }
    expect(pulls.length).toBeGreaterThan(60)
    const rmsPull = Math.sqrt(pulls.reduce((a, d) => a + d * d, 0) / pulls.length)
    expect(rmsPull).toBeGreaterThan(0.75)
    expect(rmsPull).toBeLessThan(1.3)
    // No bias: the mean deviation is a small fraction of the scatter.
    expect(Math.abs(dev.reduce((a, d) => a + d, 0) / dev.length)).toBeLessThan(0.02)
  })

  it('recovers the true parallax within its error', () => {
    if (process.env.SHOW_DIAGNOSTICS) {
      console.log(result.qa.diagnostics.map(d => (d.type === 'value' ? `${d.label}: ${d.value} ${d.unit ?? ''}` : `${d.label}: ${d.y.join(' ')}`)).join('\n'))
      console.log('truth', truth.parallax, truth.pmra, truth.pmdec, 'background mean', mean(s => s.parallax), background.length)
      console.log('fitted', JSON.stringify(fitted))
    }
    const expected = truth.parallax - mean(s => s.parallax)
    expect(Math.abs(fitted.parallax - expected)).toBeLessThan(3 * fitted.parallaxErr)
    // And it is a real measurement: better than 15 mas, a 7σ detection.
    expect(fitted.parallaxErr).toBeLessThan(15)
    expect(fitted.chi2 / fitted.dof).toBeLessThan(3)
  })

  it('recovers the true proper motion within its error', () => {
    expect(Math.abs(fitted.pmra - (truth.pmra - mean(s => s.pmra)))).toBeLessThan(3 * fitted.pmraErr)
    expect(Math.abs(fitted.pmdec - (truth.pmdec - mean(s => s.pmdec)))).toBeLessThan(3 * fitted.pmdecErr)
  })

  it('passes its checks, with a frame of background stars', () => {
    expect(result.qa.passed, JSON.stringify(result.qa.diagnostics.filter(d => d.type === 'value'))).toBe(true)
    expect(solution.references).toBeGreaterThanOrEqual(8)
    expect(fitted.catalogParallax).toBeCloseTo(279.2, 0)
    expect(result.qa.diagnostics.some(d => d.type === 'curve' && d.label.includes('wobble'))).toBe(true)
  })

  it('needs the whole baseline: half the frames, over half the arc, measure it much worse', () => {
    const half = run('parallax', { catalogs: data.astrometry.slice(0, 4) }).products[0].data as ParallaxSolution
    const star = half.stars.find(s => s.id === TARGET)!
    expect(star.parallaxErr).toBeGreaterThan(2 * fitted.parallaxErr)
  })

  it('does not depend on the order the frames are given in', () => {
    const reversed = run('parallax', { catalogs: [...data.astrometry].reverse() }).products[0].data as ParallaxSolution
    expect(reversed.stars).toEqual(solution.stars)
  })

  it('completes the campaign, step by step', () => {
    const store = createMemoryStore()
    const world = createWorld([HOME_PARAMS])
    const campaign = campaigns.get('parallax')!
    const progress = () => stepsDone(campaign, { world, playerId: 'p', products: store })
    expect(progress()).toEqual([])
    world.structures.a = { id: 'a', kind: 'telescope', owner: 'p', bodyId: 'home', site: [0, 1000, 0], instrumentId: 'prime-focus' }
    expect(progress()).toEqual([])
    for (const p of [...data.biases, ...data.flats, data.masterBias, data.masterFlat]) store.put(p)
    expect(progress()).toEqual([])
    for (const p of [...data.science, ...data.calibrated, ...data.sources, data.astrometry[0]]) store.put(p)
    expect(progress()).toEqual(['first-epoch'])
    for (const p of data.astrometry) store.put(p)
    expect(progress()).toEqual(['first-epoch', 'baseline'])
    result.products.forEach(p => store.put(p))
    expect(progress()).toEqual(campaign.steps.map(s => s.id))
  })
})
