import { describe, expect, it } from 'vitest'
import { DEG } from '../sim/astro/constants'
import { runStage } from '../sim/pipeline/stage'
import { supernovaFlux } from '../sim/sky/supernovae'
import { TARGET, rereadingContext, supernovaExposure, supernovaField, testSky } from '../testing/fixtures'
import type { NewLights } from './products'
import { stage as newLights } from './unfinished/new-lights'
import { arcsecBetween } from './supernovae'

const meta = { createdBy: 'p', createdTick: 0 }

describe('new lights', () => {
  it('finds the supernovae that are there, as bright as they are, and next to nothing else', () => {
    const exposures = [supernovaExposure('i', -60), supernovaExposure('i', -3)]
    const r = runStage(newLights, { exposures }, {}, rereadingContext(), meta), d = r.products[0].data as NewLights
    const n = TARGET(), f = supernovaField()
    const jd = (day: number) => n.peakJD + day
    const real = testSky().supernovae!({ ra: f.ra * DEG, dec: f.dec * DEG, radius: 0.15 * DEG, from: jd(-60), to: jd(0) })
      .map(s => ({ s, more: supernovaFlux(s, 'i', jd(-3)) - supernovaFlux(s, 'i', jd(-60)) }))
    const mine = d.lights.find(l => arcsecBetween(l.ra, l.dec, n.ra / DEG, n.dec / DEG) < 0.5)!
    expect(mine).toBeDefined()
    const truth = real.find(q => q.s.id === n.id)!.more
    expect(Math.abs(mine.flux - truth)).toBeLessThan(3 * mine.err + 0.03 * truth)
    expect(mine.host!.redshift).toBeCloseTo(n.redshift, 6)
    expect(d.lights.filter(l => !real.some(q => arcsecBetween(l.ra, l.dec, q.s.ra / DEG, q.s.dec / DEG) < 1)).length).toBeLessThanOrEqual(1)
  }, 120000)
})
