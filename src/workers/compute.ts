import { instruments, stages } from '../content/registry'
import { calibrateMosaic, reduceMosaic } from '../content/mosaic'
import type { MosaicCalibration } from '../content/products'
import { reduceObservation } from '../content/reduce'
import { getBody } from '../sim/body'
import { observationProduct } from '../sim/pipeline/observe'
import { runStage } from '../sim/pipeline/stage'
import type { DataProduct } from '../sim/products'
import { seedRandom } from '../sim/random'
import type { StarCatalog } from '../sim/sky/catalog'
import { createSkyModel, type SkyModel } from '../sim/sky/model'
import type { StarTile, StarTileIndex, StarTileSource } from '../sim/sky/tiles'
import type { ComputeRequest, ComputeResult, TileUpdate } from './protocol'

/**
 * The work a pipeline worker does, without the messaging: given the star
 * catalog once, answer requests by calling the same pure simulation
 * functions the main thread used to call (observationProduct, runStage).
 * The worker entry (pipeline.worker.ts) wraps this; when workers are not
 * available the client calls it directly.
 */
export interface Computer {
  init(catalog: StarCatalog): void
  /** Add real faint stars (Gaia tiles); later images include them. */
  addTiles(update: TileUpdate): void
  readonly ready: boolean
  handle(request: ComputeRequest): ComputeResult
}

export function createComputer(): Computer {
  let catalog: StarCatalog | null = null
  // Real faint stars received so far; the sky models read this source, so
  // tiles that arrive later are seen without rebuilding them.
  let tileIndex: StarTileIndex | null = null
  const tiles = new Map<number, StarTile>()
  const tileSource = (): StarTileSource | undefined =>
    tileIndex ? { index: tileIndex, tile: pix => tiles.get(pix) } : undefined
  // One sky model per universe seed (a client normally sees exactly one).
  const skies = new Map<string, SkyModel>()
  const skyFor = (seed: string): SkyModel => {
    if (!catalog) throw new Error('the star catalog has not been loaded')
    let sky = skies.get(seed)
    if (!sky) { sky = createSkyModel(catalog, seed, tileSource()); skies.set(seed, sky) }
    return sky
  }

  return {
    init(c) {
      if (c === catalog) return
      catalog = c
      skies.clear()
    },
    addTiles(update) {
      if (!tileIndex) skies.clear() // models built before had no tile source
      tileIndex = update.index
      for (const t of update.tiles) tiles.set(t.pix, t)
    },
    get ready() { return catalog !== null },
    handle(req) {
      if (req.type === 'observe') {
        const instrument = instruments.get(req.instrumentId)
        if (!instrument) throw new Error(`unknown instrument ${req.instrumentId}`)
        const product = observationProduct(req.universe, getBody(req.body), req.job, instrument, skyFor(req.universe.seed))
        return { products: [product] }
      }
      if (req.type === 'reduce') {
        const instrument = instruments.get(req.instrumentId)
        if (!instrument) throw new Error(`unknown instrument ${req.instrumentId}`)
        const ctx = { sky: skyFor(req.universe.seed), instrument: (id: string) => instruments.get(id), seedRandom }
        const product = reduceObservation(req.universe, getBody(req.body), req.job, instrument, { bias: req.bias, flat: req.flat }, ctx, req.meta)
        return { products: product ? [product] : [] }
      }
      if (req.type === 'mosaic') {
        const instrument = instruments.get(req.instrumentId)
        if (!instrument) throw new Error(`unknown instrument ${req.instrumentId}`)
        const sky = skyFor(req.universe.seed)
        const site = { universe: req.universe, body: getBody(req.body), job: req.job, instrument, sky }
        if (req.job.request.frame === 'calibration') return { products: [calibrateMosaic(site, req.meta)] }
        if (!req.calibration) throw new Error('no master frames in this filter')
        const ctx = { sky, instrument: (id: string) => instruments.get(id), seedRandom }
        return { products: [reduceMosaic(site, req.calibration as DataProduct<MosaicCalibration>, ctx, req.meta)] }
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
