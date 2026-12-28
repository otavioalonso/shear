/**
 * Test data for the variable-star campaign: programmes on the home world's
 * two telescopes, reduced as the game does (content/reduce.ts).
 */
import { instruments, stages } from '../content/registry'
import { reduceObservation, type Masters } from '../content/reduce'
import { DERELICT_ID, SMALL_DOME_ID } from '../sim/derelict'
import { HOME, newHomeWorld } from '../sim/home'
import { fillTime } from '../sim/optics/instrument'
import { observationProduct } from '../sim/pipeline/observe'
import { runStage } from '../sim/pipeline/stage'
import { SIM_DT } from '../sim/player'
import { DAY } from '../sim/astro/constants'
import type { DataProduct } from '../sim/products'
import { makeProduct } from '../sim/products'
import { gaussian, seedRandom } from '../sim/random'
import { KIND, type CalibratedCatalog } from '../content/products'
import { brightest, magnitudeAt, type VariableStar } from '../sim/sky/variables'
import { clearOfSun, gapAfter, nextUp, type ProgrammeTarget } from '../sim/programme'
import { applyCommand, skipAhead, stepWorld, type Job, type WorldState } from '../sim/world'
import { stageContext } from './fixtures'

const meta = { createdBy: 'me', createdTick: 0 }
const EPOCH = newHomeWorld('me').universe.epochJD
export const IC1613_TARGET: ProgrammeTarget = { name: 'IC 1613', ra: 16.1992, dec: 2.1178, exposure: 120 }

/** A target for the 0.9 m: exposed to a third of full at its brightest. */
export function targetOf(name: string): ProgrammeTarget {
  const v = stageContext().sky.variables().find(s => s.name === name)!
  return { name, ra: v.ra, dec: v.dec, exposure: +Math.max(0.1, fillTime(instruments.get('cassegrain-09')!, brightest(v)) / 3).toPrecision(2) }
}

/** The exposures of one programme: `visits` of each target, `days` apart. */
export function programmeJobs(structureId: typeof DERELICT_ID | typeof SMALL_DOME_ID, targets: ProgrammeTarget[], visits: number, days: number): { world: WorldState, jobs: Job[] } {
  const world = newHomeWorld('me')
  const s = world.structures[structureId]
  s.owner = 'me'
  s.building!.powered = true
  s.condition!.dust = 0
  s.condition!.focuser = s.condition!.bestFocus
  for (let i = 0; i < 1200; i++) stepWorld(world)
  const ok = applyCommand(world, { type: 'programme', player: 'me', id: 'prog', structureId, targets, visits, interval: days * DAY })
  if (!ok.ok) throw new Error(ok.error)
  const skipped = skipAhead(world, Math.round(((visits + 2) * (days + 0.5) * DAY) / SIM_DT))
  if (!skipped.ok) throw new Error(skipped.error)
  return { world, jobs: Object.values(world.jobs).sort((a, b) => a.startTick - b.startTick) }
}

const masterCache = new Map<string, Masters>()
export function mastersFor(structureId: string, instrumentId: string): Masters {
  const hit = masterCache.get(structureId)
  if (hit) return hit
  const { sky } = stageContext(), ctx = stageContext()
  const world = newHomeWorld('me')
  const frame = (f: 'bias' | 'flat', k: number) => observationProduct(world.universe, HOME, {
    id: `${f}${k}`, kind: 'observation', owner: 'me', structureId, startTick: 0, endTick: 1,
    request: { frame: f, exposure: f === 'flat' ? 5 : 0, ra: 0, dec: 0, rotation: 0 },
  }, instruments.get(instrumentId)!, sky)
  const bias = runStage(stages.get('master-bias')!, { frames: [0, 1, 2].map(k => frame('bias', k)) }, {}, ctx, meta).products[0]
  const flat = runStage(stages.get('master-flat')!, { frames: [0, 1, 2].map(k => frame('flat', k)), bias: [bias] }, {}, ctx, meta).products[0]
  const m = { bias, flat }
  masterCache.set(structureId, m)
  return m
}

/** Reduce a programme's exposures to calibrated catalogs. */
export function reduceAll(world: WorldState, jobs: Job[]): DataProduct[] {
  const ctx = stageContext()
  return jobs.flatMap(job => {
    const instrumentId = world.structures[job.structureId].instrumentId!
    return reduceObservation(world.universe, HOME, job, instruments.get(instrumentId)!, mastersFor(job.structureId, instrumentId), ctx, meta) ?? []
  })
}

/**
 * Calibrated catalogs as the reduction would leave them, without making the
 * images: each field's stars at their true magnitudes at that moment plus
 * noise, and a zero-point error per frame. For testing what comes after.
 */
export function quickCatalogs(opts: { stars: VariableStar[], instrumentId: string, structureId: string, fieldName?: string, visits: number, days: number, constants: number, noise: (v: number) => number }): DataProduct[] {
  const rng = seedRandom('quick-catalogs')
  const t0 = EPOCH
  // One field for them all (a galaxy), or one each.
  const fields = opts.fieldName ? [{ name: opts.fieldName, stars: opts.stars }] : opts.stars.map(s => ({ name: s.name, stars: [s] }))
  const out: DataProduct[] = []
  for (const f of fields) {
    const ra = f.stars.reduce((a, s) => a + s.ra, 0) / f.stars.length, dec = f.stars.reduce((a, s) => a + s.dec, 0) / f.stars.length
    const bright = Math.min(...f.stars.map(s => s.vmag))
    const steady = Array.from({ length: opts.constants }, () => ({
      ra: ra + (0.1 * (rng() - 0.5)) / Math.cos((dec * Math.PI) / 180), dec: dec + 0.1 * (rng() - 0.5), mag: bright + 0.5 + 4 * rng(),
    }))
    let jd = t0 + rng()
    for (let k = 1; k <= opts.visits; k++) {
      jd += gapAfter(opts.days, k)
      const observerAU: [number, number, number] = [30, 15, 5]
      const shift = 0.02 * gaussian(rng)
      const rows = [
        ...f.stars.map(s => ({ ra: s.ra, dec: s.dec, mag: magnitudeAt(s, jd, observerAU) })), ...steady,
      ].map(s => ({ ...s, err: opts.noise(s.mag), mag: s.mag + shift + opts.noise(s.mag) * gaussian(rng) }))
      const n = rows.length
      const data: CalibratedCatalog = {
        sources: `none-${f.name}-${k}`, ra: rows.map(r => r.ra), dec: rows.map(r => r.dec), mag: rows.map(r => r.mag), magErr: rows.map(r => r.err),
        x: new Array(n).fill(500), y: new Array(n).fill(500), match: new Array(n).fill(''), flags: new Array(n).fill(0),
        wcs: { crval: [ra, dec], crpix: [0, 0], a: [1, 0, 0, 0, 1, 0] }, zeroPoint: 25, zeroPointScatter: 0.02, astrometricRms: 0.05, epochJD: jd,
        header: {
          frame: 'science', exposure: 1, instrumentId: opts.instrumentId, structureId: opts.structureId, jobId: `${f.name}.${k}`, target: f.name,
          startJD: jd, filter: 'V', pointing: { ra, dec, rotation: 0 }, pixelScale: 0.73, gain: 2.5, readNoise: 4, saturation: 60000, observerAU,
        },
      }
      out.push(makeProduct(KIND.CALIBRATED_CATALOG, data, {
        stage: { name: 'calibrate', version: 'test', params: {} }, qa: { passed: true, diagnostics: [] }, ...meta,
      }))
    }
  }
  return out
}

/** The Cepheids of our galaxy that the 0.9 m can follow from the home world without flooding, brightest first. */
export function chartedCepheids(): VariableStar[] {
  const site = newHomeWorld('me').structures[SMALL_DOME_ID].site
  const { sky } = stageContext()
  return sky.variables().filter(v => !v.galaxy && fillTime(instruments.get('cassegrain-09')!, brightest(v)) / 3 >= 0.1
    && nextUp(HOME, site, v.ra, v.dec, 0, 10) !== null && clearOfSun(HOME, EPOCH, 0, v.ra, v.dec))
}

/** Light curves of our galaxy's Cepheids, and of IC 1613's, from quick catalogs. */
export const milkyWayCatalogs = (count = 10) => quickCatalogs({
  stars: spread(chartedCepheids(), count), instrumentId: 'cassegrain-09', structureId: SMALL_DOME_ID, visits: 30, days: 2, constants: 25, noise: () => 0.012,
})
export const galaxyCatalogs = () => quickCatalogs({
  stars: stageContext().sky.variables().filter(v => v.galaxy === 'IC 1613' && v.vmag < 22), instrumentId: 'prime-focus', structureId: DERELICT_ID,
  fieldName: 'IC 1613', visits: 30, days: 2, constants: 200,
  // As the 4 m's 120 s frames give it: 0.02 mag at V = 21, half the light, twice the error.
  noise: v => 0.02 * 10 ** (0.4 * Math.max(0, v - 21)) + 0.005,
})

/** `n` stars evenly spread in log period. */
function spread(stars: VariableStar[], n: number): VariableStar[] {
  const s = [...stars].sort((a, b) => a.period - b.period)
  if (s.length <= n) return s
  if (n === 1) return [s[s.length >> 1]]
  return Array.from({ length: n }, (_, i) => s[Math.round((i * (s.length - 1)) / (n - 1))])
}

const run = (id: string, inputs: Record<string, DataProduct[]>, params = {}) => runStage(stages.get(id)!, inputs, params, stageContext(), meta)
const once = <T>(f: () => T) => { let v: T | undefined; return () => (v ??= f()) }
export const lightCurves = once(() => run('light-curve', { catalogs: milkyWayCatalogs() }))
export const galaxyCurves = once(() => run('light-curve', { catalogs: galaxyCatalogs() }))
export const periods = once(() => run('period', { curves: lightCurves().products }))
export const galaxyPeriods = once(() => run('period', { curves: galaxyCurves().products }))
export const relation = once(() => run('period-luminosity', { stars: periods().products }))
export const distance = once(() => run('galaxy-distance', { relation: relation().products, stars: galaxyPeriods().products }))
