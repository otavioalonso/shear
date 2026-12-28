import { describe, it, expect } from 'vitest'
import { DERELICT_ID, SMALL_DOME_ID } from '../sim/derelict'
import { IC1613 } from '../sim/sky/resolved'
import { checkInputs, runStage } from '../sim/pipeline/stage'
import { stepsDone } from '../sim/progress/campaign'
import { createMemoryStore } from '../sim/pipeline/store'
import { newHomeWorld } from '../sim/home'
import { stageContext } from '../testing/fixtures'
import {
  distance, galaxyCatalogs, galaxyCurves, galaxyPeriods, lightCurves, mastersFor, milkyWayCatalogs, periods, relation,
} from '../testing/variable-fixtures'
import type { GalaxyDistance, LightCurves, PeriodLuminosity, VariableCatalog } from './products'
import { activeCampaigns, campaigns, stages } from './registry'

const truth = () => stageContext().sky.variables()

describe('light curves', () => {
  it('find the Cepheids and only them, among constant stars', () => {
    const { products, qa } = lightCurves()
    const lc = products[0].data as LightCurves
    expect(qa.passed).toBe(true)
    expect(lc.variables.map(v => v.name).sort()).toEqual(lc.fields.map(f => f.name).sort())
    expect(lc.variables.every(v => v.charted)).toBe(true)
  })
  it('take out what shifts a whole frame: constant stars scatter by their own noise, not by the frames\'', () => {
    // 0.012 mag of noise a star, 0.02 mag a frame.
    const lc = lightCurves().products[0].data as LightCurves
    const all = lc.fields.flatMap(f => f.rms.filter(r => r < 0.05)).sort((a, b) => a - b)
    expect(all[all.length >> 1]).toBeGreaterThan(0.008)
    expect(all[all.length >> 1]).toBeLessThan(0.016)
  })
  it('do not mix telescopes', () => {
    const problems = checkInputs(stages.get('light-curve')!, { catalogs: [...milkyWayCatalogs(1), ...galaxyCatalogs()] })
    expect(problems.join()).toMatch(/different telescopes/)
  })
})

describe('periods', () => {
  it('are the true ones, within their errors', () => {
    const cat = periods().products[0].data as VariableCatalog
    expect(cat.stars.length).toBeGreaterThanOrEqual(8)
    const pulls: number[] = []
    for (const s of cat.stars) {
      const v = truth().find(t => t.name === s.name)!
      expect(Math.abs(s.period / v.period - 1), s.name).toBeLessThan(0.02)
      expect(Math.abs(s.meanV - v.vmag), s.name).toBeLessThan(0.05)
      pulls.push((s.period - v.period) / s.periodErr)
    }
    // The errors mean what they say (the curves' sharper features, which three harmonics miss, widen them a little).
    const rms = Math.sqrt(pulls.reduce((a, b) => a + b * b, 0) / pulls.length)
    expect(rms).toBeGreaterThan(0.2)
    expect(rms).toBeLessThan(3)
  })
  it('come out in the other galaxy too, for nearly every star found', () => {
    const cat = galaxyPeriods().products[0].data as VariableCatalog
    const right = cat.stars.filter(s => truth().some(t => t.galaxy && Math.hypot(t.ra - s.ra, t.dec - s.dec) < 2e-4 && Math.abs(s.period / t.period - 1) < 0.02))
    expect(right.length).toBeGreaterThan(20)
    expect(right.length / cat.stars.length).toBeGreaterThan(0.9)
    expect((galaxyCurves().products[0].data as LightCurves).variables.every(v => !v.charted)).toBe(true)
  })
})

describe('the period–luminosity relation', () => {
  it('agrees with the published one', () => {
    const { products, qa } = relation()
    const r = products[0].data as PeriodLuminosity
    expect(qa.passed).toBe(true)
    // Fouqué et al. 2007 (A&A 476, 73), V band, our galaxy: M_V = −2.678 log P − 1.275, so −3.95 at 10 days.
    expect(Math.abs(r.zero - -3.95)).toBeLessThan(0.2)
    expect(Math.abs(r.slope - -2.678) / r.slopeErr).toBeLessThan(3)
  })
})

describe('the distance of IC 1613', () => {
  it('is the one the sky was made with, within its error', () => {
    const { products, qa } = distance()
    const d = products[0].data as GalaxyDistance
    expect(qa.passed).toBe(true)
    expect(d.field).toBe('IC 1613')
    expect(Math.abs(d.modulus - IC1613.modulus)).toBeLessThan(3 * d.modulusErr)
    expect(Math.abs(d.modulus - IC1613.modulus)).toBeLessThan(0.25)
  })
})

describe('the campaign', () => {
  const campaign = campaigns.get('standard-candles')!
  it('opens with First Light, and runs beside the others', () => {
    expect(activeCampaigns(new Set()).map(c => c.id)).toEqual(['first-light'])
    const open = activeCampaigns(new Set(campaigns.get('first-light')!.grants)).map(c => c.id)
    expect(open).toContain('standard-candles')
    expect(open).toContain('parallax')
  })
  it('is done by doing what it asks, and not before', () => {
    const world = newHomeWorld('me'), products = createMemoryStore()
    const done = () => stepsDone(campaign, { world, playerId: 'me', products }).length
    expect(done()).toBe(0)
    const s = world.structures[SMALL_DOME_ID]
    s.owner = 'me'
    world.structures[DERELICT_ID].owner = 'me'
    expect(done()).toBe(1)
    s.building!.powered = true
    expect(done()).toBe(2)
    const m = mastersFor(SMALL_DOME_ID, 'cassegrain-09')
    products.put(m.bias)
    expect(done()).toBe(2)
    products.put(m.flat)
    expect(done()).toBe(3)
    const steps = [milkyWayCatalogs(), lightCurves().products, periods().products, relation().products, galaxyPeriods().products, distance().products]
    steps.forEach((ps, i) => {
      for (const p of ps) products.put(p)
      expect(done()).toBe(4 + i)
    })
  }, 30_000)
})

describe('merged stars', () => {
  it('do not spoil a period: a tenth of the frames may be wrong', () => {
    const catalogs = milkyWayCatalogs(1)
    const lc = runStage(stages.get('light-curve')!, { catalogs }, {}, stageContext(), { createdBy: 'me', createdTick: 0 })
    const data = structuredClone(lc.products[0].data) as LightCurves
    const v = data.variables[0]
    for (const i of [3, 17]) v.mag[i] -= 0.8
    const p = { ...lc.products[0], data }
    const out = runStage(stages.get('period')!, { curves: [p] }, {}, stageContext(), { createdBy: 'me', createdTick: 0 })
    const star = (out.products[0].data as VariableCatalog).stars[0]
    expect(Math.abs(star.period / truth().find(t => t.name === v.name)!.period - 1)).toBeLessThan(0.02)
  })
})
