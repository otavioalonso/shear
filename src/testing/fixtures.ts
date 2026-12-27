/**
 * Shared test fixtures: a First Light data set (calibration frames, a star
 * field, and every product the First Light stages make from it), computed
 * once per test process. Stage examples (src/content/stages/*.example.ts)
 * draw their inputs from here.
 */
import { instruments, stages } from '../content/registry'
import { ASTEROID, UNIVERSE_DEFAULTS } from '../sim/asteroid'
import { observationProduct } from '../sim/pipeline/observe'
import { runStage, type StageContext } from '../sim/pipeline/stage'
import type { DataProduct } from '../sim/products'
import { seedRandom } from '../sim/random'
import { createSkyModel } from '../sim/sky/model'
import type { Job } from '../sim/world'
import { loadCatalog } from './catalog'

export const testSky = () => createSkyModel(loadCatalog(), UNIVERSE_DEFAULTS.seed)

export function stageContext(): Omit<StageContext, 'random'> & { seedRandom: typeof seedRandom } {
  return { sky: testSky(), instrument: id => instruments.get(id), seedRandom }
}

export interface FirstLightData {
  biases: DataProduct[]
  flats: DataProduct[]
  science: DataProduct
  masterBias: DataProduct
  masterFlat: DataProduct
  calibrated: DataProduct
  sources: DataProduct
  solved: DataProduct
}

/**
 * A field near Orion's belt, inside the shipped Gaia tiles: some 16 Gaia stars
 * in its 7′, none brighter than V = 11.9, so nothing floods the detector badly.
 */
export const FIELD = { ra: 82.5, dec: -2.7 }

let cached: FirstLightData | null = null

export function firstLightData(): FirstLightData {
  if (cached) return cached
  const camera = instruments.get('prime-focus')!
  const sky = testSky()
  const job = (id: string, frame: Job['request']['frame'], exposure: number): Job => ({
    id, kind: 'observation', owner: 'p', structureId: 'scope', startTick: 1000, endTick: 1000,
    request: { frame, exposure, ...FIELD, rotation: 10 },
  })
  const observe = (j: Job) => observationProduct(UNIVERSE_DEFAULTS, ASTEROID, j, camera, sky)
  const ctx = stageContext()
  const meta = { createdBy: 'p', createdTick: 0 }
  const run = (id: string, inputs: Record<string, DataProduct[]>) => runStage(stages.get(id)!, inputs, {}, ctx, meta).products[0]
  const biases = [1, 2, 3].map(i => observe(job(`b${i}`, 'bias', 0)))
  const flats = [1, 2, 3].map(i => observe(job(`f${i}`, 'flat', 5)))
  const science = observe(job('sci', 'science', 30))
  const masterBias = run('master-bias', { frames: biases })
  const masterFlat = run('master-flat', { frames: flats, bias: [masterBias] })
  const calibrated = run('detrend', { science: [science], bias: [masterBias], flat: [masterFlat] })
  const sources = run('source-extraction', { image: [calibrated] })
  const solved = run('calibrate', { sources: [sources] })
  cached = { biases, flats, science, masterBias, masterFlat, calibrated, sources, solved }
  return cached
}

/** The true best-focus reading of the focus fixtures, mm. */
export const FOCUS_TRUTH = 12.137

let focusCached: DataProduct[] | null = null

/**
 * Star frames (5 s, Orion) at seven focuser settings from 0.6 mm inside
 * to 0.6 mm outside best focus, on a clean mirror: the input of a focus curve.
 */
export function focusFrames(): DataProduct[] {
  if (focusCached) return focusCached
  const camera = instruments.get('prime-focus')!
  const sky = testSky()
  focusCached = [-0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6].map((d, i) => {
    const focuser = +(FOCUS_TRUTH + d + 0.013).toFixed(3) // not quite on the grid of truth
    const job: Job = {
      id: `focus${i}`, kind: 'observation', owner: 'p', structureId: 'scope', startTick: 2000 + 700 * i, endTick: 2000 + 700 * i,
      request: { frame: 'science', exposure: 5, ...FIELD, rotation: 10 },
      optics: { dust: 0, defocus: (focuser - FOCUS_TRUTH) * 1e-3, focuser },
    }
    return observationProduct(UNIVERSE_DEFAULTS, ASTEROID, job, camera, sky)
  })
  return focusCached
}
