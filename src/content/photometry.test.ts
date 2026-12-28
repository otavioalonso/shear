import { describe, expect, it } from 'vitest'
import { SMALL_DOME_ID } from '../sim/derelict'
import { runStage } from '../sim/pipeline/stage'
import { stageContext } from '../testing/fixtures'
import { programmeJobs, reduceAll, targetOf } from '../testing/variable-fixtures'
import { type LightCurves } from './products'
import { stages } from './registry'

/** From exposures to light curves, through the images: what the quick catalogs of the other tests leave out. */
describe('photometry of a programme\'s frames', () => {
  it('sees the Cepheid vary, and nothing else', () => {
    // A crowded field at galactic latitude −1°, with close pairs of stars in it.
    const { world, jobs } = programmeJobs(SMALL_DOME_ID, [targetOf('CY Car')], 12, 2)
    const { products } = runStage(stages.get('light-curve')!, { catalogs: reduceAll(world, jobs) }, {}, stageContext(), { createdBy: 'me', createdTick: 0 })
    const { variables, fields } = products[0].data as LightCurves
    expect(variables.map(v => v.name)).toEqual(['CY Car'])
    // Constant stars of V < 13 hold still to a hundredth of a magnitude: photon noise is 0.004 at V = 11 and 0.010 at 13.
    const steady = fields[0].rms.filter((_, i) => fields[0].mean[i] < 13).sort((a, b) => a - b)
    expect(steady.length).toBeGreaterThan(15)
    expect(steady[steady.length >> 1]).toBeLessThan(0.01)
  }, 60000)
})
