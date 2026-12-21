import { instruments, stages } from '../content/registry'
import { getBody } from '../sim/body'
import { observationProduct } from '../sim/pipeline/observe'
import { runStage } from '../sim/pipeline/stage'
import { seedRandom } from '../sim/random'
import type { StarCatalog } from '../sim/sky/catalog'
import { createSkyModel, type SkyModel } from '../sim/sky/model'
import type { ComputeRequest, ComputeResult } from './protocol'

/**
 * The work a pipeline worker does, without the messaging: given the star
 * catalog once, answer requests by calling the same pure simulation
 * functions the main thread used to call (observationProduct, runStage).
 * The worker entry (pipeline.worker.ts) wraps this; when workers are not
 * available the client calls it directly.
 */
export interface Computer {
  init(catalog: StarCatalog): void
  readonly ready: boolean
  handle(request: ComputeRequest): ComputeResult
}

export function createComputer(): Computer {
  let catalog: StarCatalog | null = null
  // One sky model per universe seed (a client normally sees exactly one).
  const skies = new Map<string, SkyModel>()
  const skyFor = (seed: string): SkyModel => {
    if (!catalog) throw new Error('the star catalog has not been loaded')
    let sky = skies.get(seed)
    if (!sky) { sky = createSkyModel(catalog, seed); skies.set(seed, sky) }
    return sky
  }

  return {
    init(c) {
      if (c === catalog) return
      catalog = c
      skies.clear()
    },
    get ready() { return catalog !== null },
    handle(req) {
      if (req.type === 'observe') {
        const instrument = instruments.get(req.instrumentId)
        if (!instrument) throw new Error(`unknown instrument ${req.instrumentId}`)
        const product = observationProduct(req.universe, getBody(req.body), req.job, instrument, skyFor(req.universe.seed))
        return { products: [product] }
      }
      const stage = stages.get(req.stageId)
      if (!stage) throw new Error(`unknown stage ${req.stageId}`)
      const out = runStage(stage, req.inputs, req.params, {
        sky: skyFor(req.seed), instrument: id => instruments.get(id), seedRandom,
      }, req.meta)
      return { products: out.products, qa: out.qa }
    },
  }
}
