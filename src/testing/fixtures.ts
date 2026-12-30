/**
 * Shared test fixtures: a First Light data set (calibration frames, a star
 * field, and every product the First Light stages make from it), computed
 * once per test process. Stage examples (src/content/stages/*.example.ts)
 * draw their inputs from here.
 */
import { reduceMosaic, reduceWindow, rereadChip } from '../content/mosaic'
import { FLAT_STEP, KIND, type ColourCatalog, type GalaxySlices, type SurveyData, type FollowUpFrame, type MosaicCalibration, type MosaicExposure } from '../content/products'
import { instruments, stages } from '../content/registry'
import { ASTEROID, UNIVERSE_DEFAULTS } from '../sim/asteroid'
import { observationProduct } from '../sim/pipeline/observe'
import { runStage, type StageContext } from '../sim/pipeline/stage'
import type { Instrument } from '../sim/optics/instrument'
import { makeProduct, type DataProduct } from '../sim/products'
import { seedRandom } from '../sim/random'
import { LENS_CLUSTERS, aimAt } from '../sim/sky/clusters'
import { DEEP_FIELDS } from '../sim/sky/fields'
import { DEG } from '../sim/astro/constants'
import { biasColumns } from '../sim/optics/synthesize'
import { supernovaFlux, type Supernova } from '../sim/sky/supernovae'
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

/** A deep field for the mosaic camera: COSMOS, which has a redshift survey. */
export const DEEP = DEEP_FIELDS.find(f => f.name === 'COSMOS')!

/**
 * The mosaic camera cut down for tests: two of its chips, a quarter of each
 * (1024² pixels), so that four filters take seconds and not a minute.
 */
export function smallMosaic(): Instrument {
  const m = instruments.get('mosaic')!
  return { ...m, chips: [{ x: -533, y: 0 }, { x: 533, y: 0 }], detector: { ...m.detector, nx: 1024, ny: 1024 } }
}

interface Field { name: string, ra: number, dec: number }
/** A cluster that bends the light of what is behind it. */
export const CLUSTER: Field = (c => ({ name: c.name, ...aimAt(c) }))(LENS_CLUSTERS.find(c => c.name === 'Abell 1689')!)

export const mosaicJob = (id: string, frame: 'science' | 'calibration', filter: string, exposure: number, field: Field = DEEP): Job => ({
  id: `${id}.${filter}`, kind: 'observation', owner: 'p', structureId: 'scope', instrumentId: 'mosaic', startTick: 1000, endTick: 2000,
  request: { frame, exposure, ra: field.ra, dec: field.dec, rotation: 0, filter, target: field.name },
})

const exposuresCached = new Map<string, DataProduct<MosaicExposure>>()

/**
 * 120 s on COSMOS (or 300 s on another field) in one filter, reduced with a perfect calibration (the
 * chips here have no pixel pattern or vignetting; calibrateMosaic has its
 * own test).
 */
export function mosaicExposure(filter: string, field: Field = DEEP): DataProduct<MosaicExposure> {
  const key = `${field.name}|${filter}`, old = exposuresCached.get(key)
  if (old) return old
  const m = smallMosaic()
  const instrument = { ...m, detector: { ...m.detector, prnu: 0, vignetting: 0 } }
  const { nx, ny, bias } = m.detector
  const job = mosaicJob('deep', 'science', filter, field === DEEP ? 120 : 300, field)
  const calibration = makeProduct<MosaicCalibration>(KIND.MOSAIC_CALIBRATION, {
    header: { structureId: 'scope', instrumentId: 'mosaic', jobId: `cal.${filter}`, filter, exposure: 5, startJD: 0, pointing: { ra: 0, dec: 0, rotation: 0 } },
    width: nx, height: ny,
    chips: m.chips!.map(() => ({ bias: new Float32Array(nx).fill(bias), flat: new Uint16Array(nx * ny).fill(1 / FLAT_STEP) })),
  }, { stage: { name: 'perfect', version: '1', params: { filter } }, createdBy: 'p', createdTick: 0 })
  const p = reduceMosaic({ universe: UNIVERSE_DEFAULTS, body: ASTEROID, job, instrument, sky: testSky() }, calibration, stageContext(),
    { createdBy: 'p', createdTick: 0 })
  exposuresCached.set(key, p)
  return p
}

let coloursCached: DataProduct<ColourCatalog> | null = null
/** The colour catalog of all four. */
export function colourCatalog(): DataProduct<ColourCatalog> {
  coloursCached ??= runStage(stages.get('colours')!, { exposures: ['g', 'r', 'i', 'z'].map(f => mosaicExposure(f)) }, {}, stageContext(),
    { createdBy: 'p', createdTick: 0 }).products[0] as DataProduct<ColourCatalog>
  return coloursCached
}

let lensingCached: ReturnType<typeof makeLensing> | null = null
/** Every step from exposures of the cluster to what the dark matter map is made of. */
export const lensingData = () => (lensingCached ??= makeLensing(CLUSTER))
function makeLensing(field: Field) {
  const run = (id: string, inputs: Record<string, DataProduct[]>, params = {}) =>
    runStage(stages.get(id)!, inputs, params, stageContext(), { createdBy: 'p', createdTick: 0 }).products[0]
  const exposures = ['g', 'r', 'i', 'z'].map(f => mosaicExposure(f, field)), deep = [exposures[1], exposures[2]]
  const stars = run('psf-model', { exposures: deep }, { order: 2 })
  const shapes = run('galaxy-shapes', { exposures: deep, stars: [stars] })
  const test = run('shear-test', { shapes: [shapes] }, { count: 3000 })
  const redshifts = run('photo-z', { catalog: [run('colours', { exposures })] }, { limit: 24, odds: 0.5 })
  return { deep, stars, shapes, test, redshifts, picture: run('colour-image', { exposures }) }
}

/** A deep field inside the patch that the great survey covers, with redshifts on record. */
export const CALIBRATION: Field = DEEP_FIELDS.find(f => f.name === 'Chandra Deep Field South')!
let calibrationCached: ReturnType<typeof makeLensing> | null = null
/** The same steps on that field: what the survey's recipe is made of. */
export const calibrationData = () => (calibrationCached ??= makeLensing(CALIBRATION))

/**
 * A recipe as good as a whole field at 300 s gives (a quarter of the test's
 * camera sees too few galaxies for that): the sky's own galaxies there,
 * sorted by their true redshifts, with a little mixing between the slices.
 */
export function surveyRecipe(exposure = 300): GalaxySlices {
  const edges = [0.2, 0.45, 0.65, 0.9, 1.4], dz = 0.05, rng = seedRandom('recipe')
  const all = testSky().galaxies({ ra: CALIBRATION.ra * DEG, dec: CALIBRATION.dec * DEG, radius: 0.25 * DEG, magLimit: 24, filter: 'i' })
    .map(g => ({ ...g, slice: edges.findIndex((e, b) => { const z = g.redshift + 0.05 * (1 + g.redshift) * (2 * rng() - 1); return b < 4 && z >= e && z < edges[b + 1] }) }))
    .filter(g => g.slice >= 0)
  return {
    field: CALIBRATION.name, exposures: { r: exposure, i: exposure }, edges, dz, m: 0.003, mErr: 0.004,
    slices: [0, 1, 2, 3].map(b => {
      const z = all.filter(g => g.slice === b).map(g => g.redshift), nz = new Array(60).fill(0)
      for (const q of z) nz[Math.min(59, Math.floor(q / dz))] += 1 / z.length
      return { density: 2.2, sigma: 0.29, nz, nzErr: nz.map(v => Math.sqrt(v / 400)), mean: z.reduce((a, v) => a + v, 0) / z.length, meanErr: 0.01, spectra: 400 }
    }),
    galaxies: { slice: Uint8Array.from(all, g => g.slice), ra: Float64Array.from(all, g => g.ra / DEG), dec: Float64Array.from(all, g => g.dec / DEG), w: new Float32Array(all.length).fill(1) },
  }
}

const passedMeta = (name: string) => ({ stage: { name, version: '1', params: {} }, createdBy: 'p', createdTick: 0, qa: { passed: true, diagnostics: [] } })
export const surveyOf = (across: number, exposure = 300, filters = ['g', 'r', 'i', 'z']): DataProduct<SurveyData> => makeProduct<SurveyData>(KIND.SURVEY, {
  survey: 's', structureId: 'scope', instrumentId: 'mosaic', filters, exposure, across, fields: Uint16Array.from({ length: across * across }, (_, k) => k),
}, passedMeta('survey'))

let surveyCached: ReturnType<typeof makeSurvey> | null = null
/** Every step from the finished survey, 755 square degrees, to the answer. */
export const surveyData = () => (surveyCached ??= makeSurvey())
function makeSurvey() {
  const run = (id: string, inputs: Record<string, DataProduct[]>, params = {}) =>
    runStage(stages.get(id)!, inputs, params, stageContext(), { createdBy: 'p', createdTick: 0 }).products[0]
  const survey = surveyOf(57), slices = makeProduct(KIND.GALAXY_SLICES, surveyRecipe(), passedMeta('recipe'))
  const shear = run('survey-shear', { survey: [survey], slices: [slices] })
  const correlations = run('shear-correlations', { shear: [shear] })
  return { survey, slices, shear, correlations, fit: run('cosmology-fit', { correlations: [correlations] }) }
}

/** The small camera with nothing uneven about it, and its perfect master frames. */
function evenCamera(filter: string) {
  const m = smallMosaic(), instrument = { ...m, detector: { ...m.detector, prnu: 0, vignetting: 0 } }, { nx, ny } = m.detector
  const calibration = makeProduct<MosaicCalibration>(KIND.MOSAIC_CALIBRATION, {
    header: { structureId: 'scope', instrumentId: 'mosaic', jobId: `cal.${filter}`, filter, exposure: 5, startJD: 0, pointing: { ra: 0, dec: 0, rotation: 0 } },
    width: nx, height: ny,
    chips: m.chips!.map((_, chip) => ({ bias: biasColumns(UNIVERSE_DEFAULTS, 'scope', instrument, chip), flat: new Uint16Array(nx * ny).fill(1 / FLAT_STEP) })),
  }, { stage: { name: 'perfect', version: '1', params: { filter } }, createdBy: 'p', createdTick: 0 })
  return { instrument, calibration }
}

const DAY = 86400, TICKS = 120
/** The world tick of a Julian date. */
const tickOf = (jd: number) => Math.round((jd - UNIVERSE_DEFAULTS.epochJD) * DAY * TICKS)

/**
 * A supernova of type Ia to find: one of COSMOS's own that peaks brighter
 * than 23 in i, whose galaxy's redshift is on record, in the first year or two. The field is
 * pointed so that it falls on a chip of the small camera.
 */
export const TARGET = (() => {
  let hit: Supernova | undefined
  return () => {
    if (hit) return hit
    const sky = testSky(), q = { ra: DEEP.ra * DEG, dec: DEEP.dec * DEG, radius: 0.45 * DEG }, from = UNIVERSE_DEFAULTS.epochJD
    const known = new Set(sky.redshifts!(q).map(z => z.redshift))
    hit = sky.supernovae!({ ...q, from: from + 100, to: from + 700 }).filter(n => n.type === 'Ia' && n.peakJD > from + 100 && n.redshift > 0.25 && n.redshift < 0.5 && known.has(n.redshift))
      .sort((a, b) => supernovaFlux(b, 'i', b.peakJD) - supernovaFlux(a, 'i', a.peakJD))[2]
    return hit
  }
})()
/** Pointed 110″ beside it, onto the middle of a chip half. */
export const supernovaField = (): Field => ({ name: DEEP.name, ra: TARGET().ra / DEG - 0.055, dec: TARGET().dec / DEG + 0.02 })

const jobsMade = new Map<string, Job>()
const againCached = new Map<string, DataProduct>()
/** An exposure of that field, 300 s, some days from the supernova's peak. */
export function supernovaExposure(filter: string, day: number, field = supernovaField()): DataProduct<MosaicExposure> {
  const key = `${filter}.${day}`, old = againCached.get(key)
  if (old) return old as DataProduct<MosaicExposure>
  const { instrument, calibration } = evenCamera(filter), startTick = tickOf(TARGET().peakJD + day)
  const job = { ...mosaicJob(`night${day}`, 'science', filter, 300, field), startTick, endTick: startTick + 300 * TICKS }
  jobsMade.set(job.id, job)
  const p = reduceMosaic({ universe: UNIVERSE_DEFAULTS, body: ASTEROID, job, instrument, sky: testSky() }, calibration, stageContext(), { createdBy: 'p', createdTick: startTick })
  againCached.set(key, p)
  return p
}
/** Follow-up frames of a place, under a name, on these days. */
export function followUp(name: string, ra: number, dec: number, filters: string[], days: number[]): DataProduct<FollowUpFrame>[] {
  return days.flatMap(day => filters.flatMap(filter => {
    const { instrument, calibration } = evenCamera(filter), startTick = tickOf(TARGET().peakJD + day), base = mosaicJob(`${name}.${day}`, 'science', filter, 300)
    const job: Job = { ...base, startTick, endTick: startTick + 300 * TICKS, request: { ...base.request, ra, dec, target: name, window: 512 } }
    const p = reduceWindow({ universe: UNIVERSE_DEFAULTS, body: ASTEROID, job, instrument, sky: testSky() }, calibration, stageContext(), { createdBy: 'p', createdTick: startTick })
    return p ? [p] : []
  }))
}
/** A context whose stages can go back to the pixels of those exposures. */
export function rereadingContext() {
  const ctx = stageContext()
  return {
    ...ctx, reread: (p: DataProduct, chip: number) => {
      const e = p.data as MosaicExposure, job = jobsMade.get(e.header.jobId)
      if (!job) throw new Error('no such job')
      const { instrument, calibration } = evenCamera(e.header.filter)
      return rereadChip({ universe: UNIVERSE_DEFAULTS, body: ASTEROID, job, instrument, sky: ctx.sky }, calibration.data, e, chip, ctx)
    },
  }
}
