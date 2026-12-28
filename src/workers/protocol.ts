import type { BodyParams } from '../sim/body'
import type { ParamValues } from '../sim/pipeline/stage'
import type { DataProduct, QA } from '../sim/products'
import type { StarCatalog } from '../sim/sky/catalog'
import type { StarTile, StarTileIndex } from '../sim/sky/tiles'
import type { Job, Universe } from '../sim/world'

/**
 * Messages between the client and a pipeline worker. Everything here is
 * plain data (structured-clonable): no functions, no class instances other
 * than typed arrays. Stages and instruments are named by id; the worker
 * holds its own copy of the content registry, so the code that runs is the
 * same module the main thread would have run.
 */

/** Read out a finished observation job: the raw image product. */
export interface ObserveRequest {
  type: 'observe'
  universe: Universe
  /** The parameters of the body the telescope stands on (world.bodies[id]). */
  body: BodyParams
  job: Job
  instrumentId: string
}

/** Run one analysis stage on the given input products. */
export interface StageRequest {
  type: 'stage'
  /** The universe seed: the sky model (simulated faint stars) depends on it. */
  seed: string
  stageId: string
  inputs: Record<string, DataProduct[]>
  params: Partial<ParamValues>
  meta: { createdBy: string, createdTick: number }
}

/** Read out an observation and reduce it straight to a calibrated catalog (content/reduce.ts). */
export interface ReduceRequest {
  type: 'reduce'
  universe: Universe
  body: BodyParams
  job: Job
  instrumentId: string
  bias: DataProduct
  flat: DataProduct
  meta: { createdBy: string, createdTick: number }
}

/** Read out and reduce a job of a mosaic camera (content/mosaic.ts): a calibration set, or with one, an exposure. */
export interface MosaicRequest {
  type: 'mosaic'
  universe: Universe
  body: BodyParams
  job: Job
  instrumentId: string
  /** The master frames in the job's filter; not for calibration sets. */
  calibration?: DataProduct
  meta: { createdBy: string, createdTick: number }
}

export type ComputeRequest = ObserveRequest | StageRequest | ReduceRequest | MosaicRequest

export interface ComputeResult {
  products: DataProduct[]
  /** The stage's QA (absent for observations). */
  qa?: QA
}

/** Real faint stars for the sky model: the tile index, and tiles the worker has not been sent yet. */
export interface TileUpdate {
  index: StarTileIndex
  tiles: StarTile[]
}

/** Client → worker. */
export type ToWorker =
  | { type: 'init', catalog: StarCatalog }
  | { type: 'tiles', update: TileUpdate }
  | { type: 'request', id: number, request: ComputeRequest }

/** Worker → client. */
export type FromWorker =
  | { id: number, ok: true, result: ComputeResult }
  | { id: number, ok: false, error: string }
