import { describe, expect, it } from 'vitest'
import { DEG } from '../sim/astro/constants'
import { runStage } from '../sim/pipeline/stage'
import { supernovaFlux } from '../sim/sky/supernovae'
import { TARGET, followUp, rereadingContext, supernovaExposure, supernovaField } from '../testing/fixtures'
import type { SupernovaCurve, SupernovaFit } from './products'
import { stage as supernovaCurve } from './unfinished/supernova-curve'
import { stage as supernovaFit } from './unfinished/supernova-fit'

const meta = { createdBy: 'p', createdTick: 0 }

describe('following one', () => {
  it('measures its light on top of its galaxy, and the fit finds what it is', () => {
    const n = TARGET(), filters = ['g', 'r', 'i'], ctx = rereadingContext(), name = `${supernovaField().name} a`
    const frames = followUp(name, n.ra / DEG, n.dec / DEG, filters, [-9, -4, 1, 7, 14, 22, 32]), before = filters.map(f => supernovaExposure(f, -60))
    expect(frames.length).toBeGreaterThan(18)
    const run = runStage(supernovaCurve, { frames, before }, {}, ctx, meta), c = run.products[0].data as SupernovaCurve
    let chi = 0
    c.jd.forEach((jd, i) => { chi += (c.flux[i] - supernovaFlux(n, c.filter[i], jd)) ** 2 / (c.err[i] ** 2 + c.quality[c.filter[i]].reference ** 2) })
    const fit = runStage(supernovaFit, { curve: run.products }, {}, ctx, meta), f = fit.products[0].data as SupernovaFit, s = n.salt!
    expect(chi / c.jd.length).toBeLessThan(1.6)
    expect(f.typeIa).toBe(true)
    expect(Math.abs(f.t0 - n.peakJD)).toBeLessThan(2)
    for (const [got, real, k] of [[f.mB, s.mB, 0], [f.x1, s.x1, 1], [f.c, s.c, 2]]) expect(Math.abs(got - real)).toBeLessThan(3 * Math.sqrt(f.cov[k][k]))
  }, 120000)
})
