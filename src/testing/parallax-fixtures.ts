/**
 * Test fixtures for parallax work: one field observed with the 4-metre
 * telescope at several epochs along the home world's orbit, taken through
 * the whole pipeline (calibration frames, detrending, source extraction,
 * precise astrometry). Computed once per test process and per configuration.
 *
 * The field is DX Cancri (V = 14.8, Gaia parallax 279 mas), a red dwarf
 * 3.6 pc away. What shows the parallax is how the orbit bends, toward the
 * Sun; seen from the home world in these years the star stands about 60°
 * from the line to the Sun, so most of the bend is across the line of sight.
 */
import { instruments, stages } from '../content/registry'
import { UNIVERSE_DEFAULTS } from '../sim/asteroid'
import { HOME } from '../sim/home'
import { DAY } from '../sim/astro/constants'
import type { Instrument } from '../sim/optics/instrument'
import { observationProduct } from '../sim/pipeline/observe'
import { runStage } from '../sim/pipeline/stage'
import type { DataProduct } from '../sim/products'
import { SIM_DT } from '../sim/player'
import type { Job } from '../sim/world'
import { stageContext, testSky } from './fixtures'

export interface ParallaxField {
  ra: number          // deg, where to point
  dec: number
  exposure: number    // s, short enough that the target does not saturate
  days: number[]      // epochs, days after the universe's epoch
}

/** Eight epochs over eight years, in which the world moves 8.5 AU. */
export const DX_CANCRI: ParallaxField = {
  ra: 127.455, dec: 26.775, exposure: 5, days: [0, 420, 840, 1260, 1680, 2100, 2520, 2940],
}

/** Four epochs: enough to exercise the stages, not to measure the parallax well. */
export const DX_CANCRI_QUICK: ParallaxField = { ...DX_CANCRI, days: [0, 200, 400, 600] }

export interface ParallaxData {
  instrument: Instrument
  structureId: string
  jobs: Job[]
  biases: DataProduct[]
  flats: DataProduct[]
  masterBias: DataProduct
  masterFlat: DataProduct
  science: DataProduct[]
  calibrated: DataProduct[]
  sources: DataProduct[]
  astrometry: DataProduct[]
}

const cache = new Map<string, ParallaxData>()

export function parallaxData(field: ParallaxField = DX_CANCRI): ParallaxData {
  const key = JSON.stringify(field)
  const hit = cache.get(key)
  if (hit) return hit
  const instrument = instruments.get('prime-focus')!
  const sky = testSky()
  const structureId = 'scope'
  const ticksPerDay = Math.round(DAY / SIM_DT)
  const job = (id: string, frame: Job['request']['frame'], exposure: number, day: number): Job => {
    const startTick = Math.round(day * ticksPerDay)
    return {
      id, kind: 'observation', owner: 'p', structureId, startTick,
      endTick: startTick + Math.max(1, Math.ceil(exposure / SIM_DT)),
      request: { frame, exposure, ra: field.ra, dec: field.dec, rotation: 0 },
    }
  }
  const observe = (j: Job) => observationProduct(UNIVERSE_DEFAULTS, HOME, j, instrument, sky)
  const ctx = stageContext()
  const meta = { createdBy: 'p', createdTick: 0 }
  const run = (id: string, inputs: Record<string, DataProduct[]>, params = {}) =>
    runStage(stages.get(id)!, inputs, params, ctx, meta).products[0]

  const biases = [1, 2, 3].map(i => observe(job(`pb${i}`, 'bias', 0, 0)))
  const flats = [1, 2, 3].map(i => observe(job(`pf${i}`, 'flat', 5, 0)))
  const masterBias = run('master-bias', { frames: biases })
  const masterFlat = run('master-flat', { frames: flats, bias: [masterBias] })
  const jobs = field.days.map((d, k) => job(`plx${k}`, 'science', field.exposure, d))
  const science = jobs.map(observe)
  const calibrated = science.map(s => run('detrend', { science: [s], bias: [masterBias], flat: [masterFlat] }))
  // No fake stars: completeness is not what these tests are about, and it triples the time.
  const sources = calibrated.map(c => run('source-extraction', { image: [c] }, { fakes: 0 }))
  const astrometry = calibrated.map((c, k) => run('astrometry', { image: [c], sources: [sources[k]] }))
  const data = { instrument, structureId, jobs, biases, flats, masterBias, masterFlat, science, calibrated, sources, astrometry }
  cache.set(key, data)
  return data
}
