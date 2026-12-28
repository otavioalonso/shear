import type { Body } from '../sim/body'
import type { Instrument } from '../sim/optics/instrument'
import { observationProduct } from '../sim/pipeline/observe'
import { runStage, type StageContext } from '../sim/pipeline/stage'
import type { DataProduct } from '../sim/products'
import type { seedRandom } from '../sim/random'
import type { Job, Universe } from '../sim/world'
import { imageOf, type CalibratedCatalog } from './products'
import { stages } from './registry'

/** What the automatic reduction needs of a telescope: its master frames. */
export interface Masters { bias: DataProduct, flat: DataProduct }

/** The planted fake stars that measure completeness are left out: they do not change the catalog, and take half the time. */
export const EXTRACTION = { fakes: 0 }

/**
 * The automatic reduction of a programme's frames: read out, detrend,
 * extract, calibrate, with every stage at its defaults, keeping only the
 * calibrated catalog. The same stages the player runs by hand, so the
 * catalog's inputs trace back to the same intermediate products; those can
 * be made again from the job at any time. Null if the frame could not be
 * matched to the sky.
 */
export function reduceObservation(
  universe: Universe, body: Body, job: Job, instrument: Instrument, masters: Masters,
  ctx: Omit<StageContext, 'random'> & { seedRandom: typeof seedRandom }, meta: { createdBy: string, createdTick: number },
): DataProduct | null {
  const run = (id: string, inputs: Record<string, DataProduct[]>, params = {}) => runStage(stages.get(id)!, inputs, params, ctx, meta).products[0]
  const raw = observationProduct(universe, body, job, instrument, ctx.sky)
  const image = run('detrend', { science: [raw], bias: [masters.bias], flat: [masters.flat] })
  const sources = run('source-extraction', { image: [image] }, EXTRACTION)
  return run('calibrate', { sources: [sources] }) ?? null
}

/** The newest good master frames of a telescope, or null if it lacks one. */
export function mastersOf(products: readonly DataProduct[], structureId: string): Masters | null {
  const newest = (frame: string) => products.filter(p => p.kind === 'image' && p.qa?.passed
    && imageOf(p).header.frame === frame && imageOf(p).header.structureId === structureId)
    .sort((a, b) => b.createdTick - a.createdTick)[0]
  const bias = newest('master-bias'), flat = newest('master-flat')
  return bias && flat ? { bias, flat } : null
}

/** The exposures that already have a calibrated catalog among these products. */
export const reducedJobs = (products: readonly DataProduct[]) =>
  new Set(products.filter(p => p.kind === 'calibrated-catalog').map(p => (p.data as CalibratedCatalog).header?.jobId))
