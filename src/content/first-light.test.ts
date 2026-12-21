import { describe, it, expect } from 'vitest'
import { ASTEROID, ASTEROID_PARAMS, UNIVERSE_DEFAULTS } from '../sim/asteroid'
import { ARCSEC, DEG } from '../sim/astro/constants'
import { radecToVector } from '../sim/astro/frames'
import { collectingArea } from '../sim/optics/instrument'
import { synthesize } from '../sim/optics/synthesize'
import { observationProduct } from '../sim/pipeline/observe'
import { runStage, type StageContext } from '../sim/pipeline/stage'
import { createMemoryStore } from '../sim/pipeline/store'
import type { DataProduct } from '../sim/products'
import { stepsDone } from '../sim/progress/campaign'
import { seedRandom } from '../sim/random'
import { createSkyModel } from '../sim/sky/model'
import { fromStandard, tangentPlane } from '../sim/sky/projection'
import { photonRate } from '../sim/sky/photometry'
import { createWorld, type Job } from '../sim/world'
import { loadCatalog } from '../testing/catalog'
import { campaigns, instruments, stages } from './registry'
import type { CalibratedCatalog, FocusCurve } from './products'
import { FOCUS_TRUTH, focusFrames } from '../testing/fixtures'

const sky = createSkyModel(loadCatalog(), UNIVERSE_DEFAULTS.seed)
const camera = instruments.get('starter-camera')!
const ctx: Omit<StageContext, 'random'> & { seedRandom: typeof seedRandom } = {
  sky, instrument: id => instruments.get(id), seedRandom,
}
const meta = { createdBy: 'p', createdTick: 0 }
const target = { ra: 83.8, dec: -5.4 } // Orion's belt

const job = (id: string, frame: Job['request']['frame'], exposure: number): Job => ({
  id, kind: 'observation', owner: 'p', structureId: 'scope', startTick: 1000, endTick: 1000,
  request: { frame, exposure, ...target, rotation: 10 },
})
const observe = (j: Job) => observationProduct(UNIVERSE_DEFAULTS, ASTEROID, j, camera, sky)
const run = (id: string, inputs: Record<string, DataProduct[]>, params = {}) =>
  runStage(stages.get(id)!, inputs, params, ctx, meta)

describe('First Light, end to end', () => {
  const biases = [1, 2, 3].map(i => observe(job(`b${i}`, 'bias', 0)))
  const flats = [1, 2, 3].map(i => observe(job(`f${i}`, 'flat', 5)))
  const scienceJob = job('sci', 'science', 10)
  const science = observe(scienceJob)
  const truth = synthesize({ universe: UNIVERSE_DEFAULTS, body: ASTEROID, structureId: 'scope', job: scienceJob, instrument: camera, sky }).truth

  const bias = run('master-bias', { frames: biases })
  const flat = run('master-flat', { frames: flats, bias: bias.products })
  const calibrated = run('detrend', { science: [science], bias: bias.products, flat: flat.products })
  const sources = run('source-extraction', { image: calibrated.products })
  const solved = run('calibrate', { sources: sources.products })
  const cat = solved.products[0].data as CalibratedCatalog

  it('every stage passes its own checks', () => {
    if (process.env.SHOW_DIAGNOSTICS) {
      for (const [name, r] of Object.entries({ bias, flat, calibrated, sources, solved })) {
        console.log(name, r.qa.diagnostics.filter(d => d.type === 'value').map(d => `${d.label}=${d.value}${d.unit ?? ''}`).join('; '))
      }
      console.log('truth pointing', truth.ra, truth.dec, truth.rotation, 'stars on chip', truth.stars.length)
    }
    for (const [name, r] of Object.entries({ bias, flat, calibrated, sources, solved })) {
      expect(r.qa.passed, `${name}: ${JSON.stringify(r.qa.diagnostics.filter(d => d.type === 'value'))}`).toBe(true)
    }
  })

  it('finds where the camera really pointed', () => {
    const reported = radecToVector(target.ra * DEG, target.dec * DEG)
    const real = radecToVector(truth.ra * DEG, truth.dec * DEG)
    // The mount was off by arcminutes...
    expect(Math.acos(Math.min(1, reported.dot(real))) / ARCSEC).toBeGreaterThan(60)
    // ...and the solved field centre (the sky position of the centre pixel) lands within half a pixel of the truth.
    const solvedCentre = fromStandard(tangentPlane(target.ra, target.dec), cat.wcs.a[2], cat.wcs.a[5])
    expect(Math.acos(Math.min(1, solvedCentre.dot(real))) / ARCSEC).toBeLessThan(12)
  })

  it('places matched stars on the sky to a fraction of a pixel', () => {
    // Compare calibrated positions with the true positions of the same stars.
    let worst = 0, n = 0
    for (let k = 0; k < cat.ra.length; k++) {
      if (!cat.match[k]) continue
      const star = truth.stars.find(s => s.id === cat.match[k])
      if (!star) continue
      const d = Math.hypot(star.x - cat.x[k], star.y - cat.y[k])
      worst = Math.max(worst, d)
      n++
    }
    expect(n).toBeGreaterThan(10)
    expect(worst).toBeLessThan(1.5)
  })

  it('measures the zero point the optics predict', () => {
    // 1 e⁻/s: photonRate(m) × area × throughput = 1
    const expected = 2.5 * Math.log10(photonRate(0, camera.filter) * collectingArea(camera) * camera.throughput)
    expect(cat.zeroPoint).toBeGreaterThan(expected - 0.15)
    expect(cat.zeroPoint).toBeLessThan(expected + 0.15)
  })

  it('recovers simulated (fainter-than-catalog) stars with sensible magnitudes', () => {
    const errs: number[] = []
    for (const s of truth.stars) {
      if (s.source !== 'simulated' || s.vmag > 11) continue
      let best = -1, bd = 1.5
      for (let k = 0; k < cat.x.length; k++) {
        const d = Math.hypot(cat.x[k] - s.x, cat.y[k] - s.y)
        if (d < bd) { bd = d; best = k }
      }
      if (best >= 0 && Number.isFinite(cat.mag[best])) errs.push(cat.mag[best] - s.vmag)
    }
    expect(errs.length).toBeGreaterThan(50)
    errs.sort((a, b) => a - b)
    expect(Math.abs(errs[errs.length >> 1])).toBeLessThan(0.1) // median bias
  })

  it('completes the campaign, step by step', () => {
    const store = createMemoryStore()
    const world = createWorld([ASTEROID_PARAMS])
    const fl = campaigns.get('first-light')!
    const progress = () => stepsDone(fl, { world, playerId: 'p', products: store })
    expect(progress()).toEqual([])
    // Found and claimed: dusty and out of focus.
    world.structures.scope = {
      id: 'scope', kind: 'telescope', owner: 'p', bodyId: 'asteroid', site: [0, 1000, 0], instrumentId: camera.id,
      condition: { dust: 0.4, focuser: FOCUS_TRUTH + 0.06, bestFocus: FOCUS_TRUTH },
    }
    expect(progress()).toEqual(['find', 'power'])
    world.structures.scope.condition!.dust = 0
    for (const p of [...biases, ...flats, science]) store.put(p)
    expect(progress()).toEqual(['find', 'power', 'clean', 'bias', 'flat'])
    // A focus run, then the focuser set where the curve bottoms out.
    const focus = runStage(stages.get('focus-curve')!, { frames: focusFrames() }, {}, ctx, meta)
    focus.products.forEach(p => store.put(p))
    expect(progress()).toEqual(['find', 'power', 'clean', 'bias', 'flat'])
    world.structures.scope.condition!.focuser = +(focus.products[0].data as FocusCurve).best.toFixed(3)
    expect(progress()).toEqual(['find', 'power', 'clean', 'bias', 'flat', 'focus', 'science'])
    for (const r of [bias, flat, calibrated, sources, solved]) r.products.forEach(p => store.put(p))
    // The automatic solution does not count: the last step is done by hand.
    expect(progress()).toEqual(fl.steps.map(s => s.id).slice(0, -1))
    const cat = solved.products[0].data as CalibratedCatalog
    const pairs = cat.match.map((id, i) => [i, id] as [number, string]).filter(([, id]) => id).slice(0, 12)
    const byHand = run('plate-solve', { sources: sources.products }, { pairs: JSON.stringify(pairs) })
    byHand.products.forEach(p => store.put(p))
    expect(progress()).toEqual(fl.steps.map(s => s.id))
  }, 60000) // seven focus frames are made on the way
})
