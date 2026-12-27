/**
 * First Light under the real sky: the same observations and stages as
 * src/content/first-light.test.ts, but the faint stars are Gaia DR3's
 * (public/data/gaia) instead of simulated ones.
 */
import { describe, it, expect } from 'vitest'
import { instruments, stages } from '../content/registry'
import type { CalibratedCatalog } from '../content/products'
import { ASTEROID, UNIVERSE_DEFAULTS } from '../sim/asteroid'
import { DEG } from '../sim/astro/constants'
import { synthesize } from '../sim/optics/synthesize'
import { observationProduct } from '../sim/pipeline/observe'
import { runStage, type StageContext } from '../sim/pipeline/stage'
import type { DataProduct } from '../sim/products'
import { seedRandom } from '../sim/random'
import { createSkyModel } from '../sim/sky/model'
import type { Job } from '../sim/world'
import { loadCatalog } from './catalog'
import { FIELD } from './fixtures'
import { loadGaiaTiles } from './gaia'

const sky = createSkyModel(loadCatalog(), UNIVERSE_DEFAULTS.seed, loadGaiaTiles())
const camera = instruments.get('prime-focus')!
const ctx: Omit<StageContext, 'random'> & { seedRandom: typeof seedRandom } = {
  sky, instrument: id => instruments.get(id), seedRandom,
}
const meta = { createdBy: 'p', createdTick: 0 }
const target = FIELD

const job = (id: string, frame: Job['request']['frame'], exposure: number): Job => ({
  id, kind: 'observation', owner: 'p', structureId: 'scope', startTick: 1000, endTick: 1000,
  request: { frame, exposure, ...target, rotation: 10 },
})
const observe = (j: Job) => observationProduct(UNIVERSE_DEFAULTS, ASTEROID, j, camera, sky)
const run = (id: string, inputs: Record<string, DataProduct[]>, params = {}) =>
  runStage(stages.get(id)!, inputs, params, ctx, meta)

describe('First Light under the real (Gaia) sky', () => {
  // Short: Gaia's stars would fill their pixels in 30 s.
  const scienceJob = job('sci', 'science', 2)
  const truth = synthesize({ universe: UNIVERSE_DEFAULTS, body: ASTEROID, structureId: 'scope', job: scienceJob, instrument: camera, sky }).truth

  it('observes real stars there, down to V = 15, with simulated ones beyond', () => {
    // The camera's field (pointing errors included) lies inside the tiles.
    expect(sky.pending!({ ra: target.ra * DEG, dec: target.dec * DEG, radius: 0.2 * DEG, magLimit: 15 })).toEqual([])
    expect(truth.stars.filter(s => s.source === 'gaia').length).toBeGreaterThan(10)
    // The tiles end at G = 15, near V = 15 for blue stars and 16 for red ones.
    expect(truth.stars.every(s => s.source === 'gaia' || s.vmag > 15)).toBe(true)
  })

  it('passes every stage and measures Gaia stars at their Gaia magnitudes', () => {
    const bias = run('master-bias', { frames: [1, 2, 3].map(i => observe(job(`b${i}`, 'bias', 0))) })
    const flat = run('master-flat', { frames: [1, 2, 3].map(i => observe(job(`f${i}`, 'flat', 5))), bias: bias.products })
    const calibrated = run('detrend', { science: [observe(scienceJob)], bias: bias.products, flat: flat.products })
    const sources = run('source-extraction', { image: calibrated.products })
    const solved = run('calibrate', { sources: sources.products })
    for (const [name, r] of Object.entries({ bias, flat, calibrated, sources, solved })) {
      expect(r.qa.passed, `${name}: ${JSON.stringify(r.qa.diagnostics.filter(d => d.type === 'value'))}`).toBe(true)
    }
    // Isolated, well-exposed Gaia stars (V > 13, so unsaturated) come out at the V the
    // Riello et al. relation gives them, within the photometric calibration.
    const cat = solved.products[0].data as CalibratedCatalog
    const errs: number[] = []
    for (const s of truth.stars) {
      if (s.source !== 'gaia' || s.vmag < 13) continue
      let best = -1, bd = 1.5
      for (let k = 0; k < cat.x.length; k++) {
        const d = Math.hypot(cat.x[k] - s.x, cat.y[k] - s.y)
        if (d < bd) { bd = d; best = k }
      }
      if (best >= 0 && Number.isFinite(cat.mag[best])) errs.push(cat.mag[best] - s.vmag)
    }
    expect(errs.length).toBeGreaterThan(5)
    errs.sort((a, b) => a - b)
    expect(Math.abs(errs[errs.length >> 1])).toBeLessThan(0.1)
  }, 60_000)
})
