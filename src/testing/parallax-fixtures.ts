/**
 * Test fixtures for parallax work: one field observed with the astrograph
 * at several epochs along the asteroid's orbit, taken through the whole
 * pipeline (calibration frames, detrending, source extraction, precise
 * astrometry). Computed once per test process and per configuration.
 *
 * The default field is HIP 32984 (Gliese 250 A, V = 6.6, Hipparcos parallax
 * 114.8 mas), a K dwarf 8.7 pc away in the Milky Way's plane, so its
 * background is rich in reference stars. Seen from the asteroid it is never
 * closer than 31° to the Sun, so it can be observed all year.
 */
import { instruments, stages } from '../content/registry'
import { ASTEROID, UNIVERSE_DEFAULTS } from '../sim/asteroid'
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
  /** Detector window (pixels on a side); smaller is faster, with fewer reference stars. */
  window?: number
}

/** Eight epochs over one orbit (1470 days of the asteroid's 1570-day year), read out as a 1024-pixel window. */
export const GLIESE_250: ParallaxField = {
  ra: 103.08, dec: -5.17, exposure: 2, days: [0, 210, 420, 630, 840, 1050, 1260, 1470], window: 1024,
}

/** Four epochs: enough to exercise the stages, not to measure the parallax well. */
export const GLIESE_250_QUICK: ParallaxField = { ...GLIESE_250, days: [0, 200, 400, 600] }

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

/**
 * The astrograph, or a central window of its detector: a subarray read-out,
 * the same pixels and optics with fewer pixels read, so faster to simulate.
 * It keeps the instrument's id (it is the same instrument); fixtures with
 * different windows use different sites, so the detector's fixed patterns
 * (cached per site and instrument) never mix sizes.
 */
export function astrographWindow(window?: number): Instrument {
  const full = instruments.get('astrograph')!
  if (!window || window >= full.detector.nx) return full
  return { ...full, detector: { ...full.detector, nx: window, ny: window } }
}

export function parallaxData(field: ParallaxField = GLIESE_250): ParallaxData {
  const key = JSON.stringify(field)
  const hit = cache.get(key)
  if (hit) return hit
  const instrument = astrographWindow(field.window)
  const sky = testSky()
  const structureId = `astrograph-site-${instrument.detector.nx}`
  const ticksPerDay = Math.round(DAY / SIM_DT)
  const job = (id: string, frame: Job['request']['frame'], exposure: number, day: number): Job => {
    const startTick = Math.round(day * ticksPerDay)
    return {
      id, kind: 'observation', owner: 'p', structureId, startTick,
      endTick: startTick + Math.max(1, Math.ceil(exposure / SIM_DT)),
      request: { frame, exposure, ra: field.ra, dec: field.dec, rotation: 0 },
    }
  }
  const observe = (j: Job) => observationProduct(UNIVERSE_DEFAULTS, ASTEROID, j, instrument, sky)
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
