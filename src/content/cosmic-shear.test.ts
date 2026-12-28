import { describe, it, expect } from 'vitest'
import { DEG } from '../sim/astro/constants'
import { runStage } from '../sim/pipeline/stage'
import { makeProduct, type DataProduct } from '../sim/products'
import { hiddenUniverse } from '../sim/sky/structure'
import { FIELD_FILL, FIELD_STEP, surveyArea } from '../sim/survey'
import { newHomeWorld } from '../sim/home'
import { UNIVERSE_DEFAULTS } from '../sim/asteroid'
import { calibrationData, stageContext, surveyData, surveyOf, surveyRecipe, testSky } from '../testing/fixtures'
import { KIND, type CosmologyFit, type CosmologyResult, type GalaxySlices, type ShearFields } from './products'
import { instruments, stages } from './registry'
import { surveyProduct } from './survey'

const run = (id: string, inputs: Record<string, DataProduct[]>, params = {}) =>
  runStage(stages.get(id)!, inputs, params, stageContext(), { createdBy: 'p', createdTick: 0 })

it('the survey\'s fields are as wide as the mosaic camera, detector by detector', () => {
  const m = instruments.get('mosaic')!, d = m.detector, pixel = d.pixelSize / m.focalLength / DEG
  const xs = m.chips!.map(c => c.x), ys = m.chips!.map(c => c.y), wide = Math.max(...xs) - Math.min(...xs)
  // From one detector to the next, twice: so that the gap at the edge of a field is as wide as that in its middle.
  expect(Math.max(...ys) - Math.min(...ys)).toBe(wide)
  const step = d.nx + wide
  expect(step * pixel).toBeCloseTo(FIELD_STEP, 3)
  expect((m.chips!.length * d.nx * d.ny) / step ** 2).toBeCloseTo(FIELD_FILL, 3)
})

describe('from one deep field to a recipe', () => {
  it('knows how far the galaxies of each slice are', () => {
    const { shapes, test, redshifts } = calibrationData()
    const r = run('redshift-slices', { shapes: [shapes], test: [test], redshifts: [redshifts] }, { slices: 2 }), d = r.products[0].data as GalaxySlices
    // Truth: the sky's own redshifts of the same galaxies.
    const sky = testSky().galaxies({ ra: 53.12 * DEG, dec: -27.8 * DEG, radius: 0.3 * DEG, magLimit: 25.5, filter: 'i' })
    d.slices.forEach((s, b) => {
      let sum = 0, w = 0
      for (let k = 0; k < d.galaxies.ra.length; k++) {
        if (d.galaxies.slice[k] !== b) continue
        const ra = d.galaxies.ra[k] * DEG, dec = d.galaxies.dec[k] * DEG
        const g = sky.filter(q => Math.hypot((q.ra - ra) * Math.cos(dec), q.dec - dec) < (0.8 / 3600) * DEG).sort((p, q) => p.imag - q.imag)[0]
        if (g) { sum += d.galaxies.w[k] * g.redshift; w += d.galaxies.w[k] }
      }
      expect(Math.abs(s.mean - sum / w)).toBeLessThan(3 * s.meanErr + 0.01)
      expect(s.nz.reduce((a, v) => a + v, 0)).toBeCloseTo(1, 9)
      expect(s.sigma).toBeGreaterThan(0.15); expect(s.sigma).toBeLessThan(0.5)
    })
    expect(d.slices[1].mean).toBeGreaterThan(d.slices[0].mean + 0.2)
    expect(d.exposures).toEqual({ r: 300, i: 300 })
  }, 120_000)
})

describe('from a survey to the universe', () => {
  it('takes only a survey photographed as the deep field was', () => {
    const slices = [makeProduct(KIND.GALAXY_SLICES, surveyRecipe(), { stage: { name: 'r', version: '1', params: {} }, createdBy: 'p', createdTick: 0, qa: { passed: true, diagnostics: [] } })]
    expect(() => run('survey-shear', { survey: [surveyOf(10, 120)], slices })).toThrow(/alike/)
    expect(() => run('survey-shear', { survey: [surveyOf(10, 300, ['g', 'r'])], slices })).toThrow(/no i/)
    const w = newHomeWorld('me')
    expect(surveyProduct(w, { id: 'x', owner: 'me', structureId: 's', instrumentId: 'mosaic', filters: ['r'], exposure: 300, across: 10, done: [], running: false, wake: 0 }, { createdBy: 'me', createdTick: 0 })).toBeNull()
  })
  it('sees the matter, in the pattern that gravity makes and no other', () => {
    const { shear, correlations } = surveyData(), f = shear.data as ShearFields
    expect(shear.qa!.passed).toBe(true)
    expect(f.area).toBeCloseTo(surveyArea(57 * 57), 6)
    // Between the fields' detectors and outside them there is nothing; inside, as many galaxies as the recipe says.
    const n = f.slices.reduce((s, q) => s + q.count.reduce((a, v) => a + v, 0), 0)
    expect(n / (f.area * 3600 * FIELD_FILL * 8.8)).toBeCloseTo(1, 2)
    expect(correlations.qa!.passed).toBe(true)
  }, 120_000)
  it('finds the hidden universe, and says so only when the seal is broken', () => {
    const { fit } = surveyData(), truth = hiddenUniverse(UNIVERSE_DEFAULTS.seed), d = fit.data as CosmologyFit
    expect(fit.qa!.passed).toBe(true)
    expect(d.chi2 / d.dof).toBeGreaterThan(0.6); expect(d.chi2 / d.dof).toBeLessThan(1.5)
    const r = run('unblinding', { fit: [fit] }), [s8, matter] = (r.products[0].data as CosmologyResult).values
    expect(s8.truth).toBe(truth.s8)
    expect(s8.error / s8.value).toBeLessThan(0.04)
    // Einstein's constant was assumed, and is not quite what this universe has: that costs about one error.
    expect(Math.abs(s8.value - truth.s8)).toBeLessThan(3 * s8.error)
    expect(Math.abs(matter.value - truth.omegaM)).toBeLessThan(3 * matter.error)
    // Nothing that the fit shows gives the answer away.
    const shown = JSON.stringify(fit.qa!.diagnostics)
    for (const v of [s8.value, matter.value]) for (const digits of [2, 3]) expect(shown).not.toContain(`"value":"${v.toFixed(digits)}`)
    for (const c of fit.qa!.diagnostics) if (c.type === 'curve' && c.label.startsWith('Universes')) expect(Math.abs(c.x.reduce((a, v) => a + v, 0) / c.x.length)).toBeLessThan(0.02)
  }, 120_000)
})
