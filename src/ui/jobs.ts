import { instruments } from '../content/registry'
import { KIND } from '../content/products'
import { mosaicCalibration, mosaicJobs } from '../content/mosaic'
import { mastersOf, reducedJobs } from '../content/reduce'
import { surveyProduct } from '../content/survey'
import { surveyArea } from '../sim/survey'
import type { Job, WorldState } from '../sim/world'
import { telescopeName } from './describe'
import { game, productsLoaded, toast } from '../scene/game'
import { pipeline } from '../workers/client'
import { prefetchStars, workerTiles } from '../scene/skyData'
import { DEG } from '../sim/astro/constants'
import { fieldReach, pixelScale, type Instrument } from '../sim/optics/instrument'

/**
 * Turns finished observation jobs into raw images, in a pipeline worker so
 * the frame rate holds while a frame is read out. An image is a pure
 * function of its job, so nothing but the job needs saving: after a reload
 * the frames are simply computed again (and so are not kept in IndexedDB,
 * see scene/game.ts).
 *
 * A programme's frames are many and need no eyes: the worker reduces each
 * straight to its calibrated catalog (content/reduce.ts), which is small and
 * kept. They wait until their telescope has master frames.
 */
const done = new Set<string>()
let reading: Job | null = null
/** The world tick when this page first looked: jobs that ended before were read out in an earlier session. */
let sessionStart: number | null = null

const capitalised = (s: string) => s[0].toUpperCase() + s.slice(1)

/** What the camera is doing after an exposure, for a status line; null when idle. */
export function readoutStatus(): string | null {
  if (!reading) {
    if (mosaics.size) return `Reading out and reducing ${mosaics.size + mosaicsWaiting} frame${mosaics.size + mosaicsWaiting > 1 ? 's' : ''} of the mosaic camera, 17 million pixels each…`
    return reducing.size ? `Reducing programme frames: ${reducing.size + waiting} to go…` : null
  }
  if (sessionStart !== null && reading.endTick <= sessionStart) return 'Restoring raw frames from your saved exposures…'
  return `Reading out ${reading.request.frame} frame…`
}

/** Programme frames being reduced now, and how many more could be. */
const reducing = new Set<string>()
let waiting = 0
/** Frames reduced at once: as many as there are workers. */
const AT_ONCE = 2
let toldAboutMasters = ''
/** Mosaic frames being reduced now, and how many more could be. */
const mosaics = new Set<string>()
let mosaicsWaiting = 0
let toldAboutFilters = ''

/** What a job's image needs: its telescope's instrument and body, or null if they are gone. */
function setting(world: WorldState, job: Job) {
  const structure = world.structures[job.structureId]
  const body = structure && world.bodies[structure.bodyId]
  // The camera that took it; another may be on the telescope by now.
  const id = job.instrumentId ?? structure?.instrumentId
  const instrument = id ? instruments.get(id) : undefined
  return structure && body && instrument ? { structure, body, instrument } : null
}

/** The real stars of the job's field (with room for the mount's pointing error) must be loaded before its frame is made, or simulated ones stand in. */
function starsFor(job: Job, instrument: Instrument) {
  const radius = fieldReach(instrument) * pixelScale(instrument) + 5 * instrument.pointingError * DEG
  return prefetchStars({ ra: job.request.ra * DEG, dec: job.request.dec * DEG, radius, magLimit: 99 })
}

/** Whether a job was taken with a mosaic camera: those go to the camera's own data system (content/mosaic.ts). */
const isMosaic = (job: Job) => !!instruments.get(job.instrumentId ?? '')?.chips

/** Read out and reduce the mosaic camera's frames, calibration sets first; exposures wait for theirs. */
export function reduceMosaics(): void {
  const { runner, catalog } = game
  if (!runner || !catalog || !productsLoaded || mosaics.size + reducing.size >= AT_ONCE) return
  const world = runner.world
  const due = Object.values(world.jobs)
    .filter(j => isMosaic(j) && !j.survey && j.owner === game.localId && j.endTick <= world.tick && !done.has(j.id) && !mosaics.has(j.id))
  if (!due.length) { mosaicsWaiting = 0; return }
  const products = game.products.list()
  const have = mosaicJobs(products)
  const todo = due.filter(j => { if (have.has(j.id)) done.add(j.id); return !have.has(j.id) })
    .sort((a, b) => Number(b.request.frame === 'calibration') - Number(a.request.frame === 'calibration') || a.endTick - b.endTick)
  const calibrationOf = (j: Job) => mosaicCalibration(products, j.structureId, j.request.filter ?? '') ?? undefined
  const ready = todo.filter(j => j.request.frame === 'calibration' || calibrationOf(j))
  // Filters with exposures but no calibration set, taken or under way.
  const lacking = [...new Set(todo.filter(j => !ready.includes(j)).map(j => j.request.filter ?? ''))]
    .filter(f => !Object.values(world.jobs).some(j => isMosaic(j) && j.request.frame === 'calibration' && j.request.filter === f && !done.has(j.id)))
  if (lacking.length && toldAboutFilters !== lacking.join()) {
    toldAboutFilters = lacking.join()
    toast(`The mosaic camera's frames in ${lacking.join(', ')} wait for a calibration set in the same filter.`, 'info')
  }
  const now = ready.slice(0, AT_ONCE - mosaics.size - reducing.size)
  mosaicsWaiting = ready.length - now.length
  for (const job of now) {
    const at = setting(world, job)
    if (!at) { done.add(job.id); continue }
    const { frame, filter, target } = job.request
    mosaics.add(job.id)
    starsFor(job, at.instrument)
      .then(() => pipeline().run(catalog, {
        type: 'mosaic', universe: world.universe, body: at.body, job, instrumentId: at.instrument.id,
        calibration: frame === 'calibration' ? undefined : calibrationOf(job),
        meta: { createdBy: game.localId, createdTick: job.endTick },
      }, workerTiles()))
      .then(({ products: [p] }) => {
        game.products.put(p)
        if (frame === 'calibration') toast(`Master frames in ${filter}: ${p.qa?.passed ? 'good' : 'not good enough'}.`, p.qa?.passed ? 'good' : 'bad')
        else toast(p.qa?.passed ? `${target ?? 'Exposure'} in ${filter}: reduced.` : `${target ?? 'Exposure'} in ${filter}: some chips could not be matched to the sky.`, p.qa?.passed ? 'good' : 'bad')
      })
      .catch(err => toast(`A mosaic frame in ${filter} could not be reduced: ${(err as Error).message}`, 'bad'))
      .finally(() => { done.add(job.id); mosaics.delete(job.id) })
  }
}

const surveysTold = new Set<string>()
/** What surveys have taken, once they are finished or stopped: ready to be measured. */
export function collectSurveys(): void {
  const { runner } = game
  if (!runner || !productsLoaded) return
  const world = runner.world
  for (const v of Object.values(world.surveys)) {
    // The last field of a finished one may be under way still.
    if (v.owner !== game.localId || v.running || (world.jobs[`${v.id}.now`]?.endTick ?? 0) > world.tick) continue
    const key = `${v.id}|${v.done.length}`
    if (surveysTold.has(key)) continue
    surveysTold.add(key)
    const p = surveyProduct(world, v, { createdBy: game.localId, createdTick: world.tick })
    if (!p || game.products.get(p.id)) continue
    game.products.put(p)
    toast(`Survey: ${surveyArea(v.done.length).toFixed(0)} square degrees are ready to be measured.`, 'good')
  }
}

/** Reduce the frames that programmes have taken since the last look. */
export function reduceProgrammes(): void {
  const { runner, catalog } = game
  if (!runner || !catalog || !productsLoaded || mosaics.size + reducing.size >= AT_ONCE) return
  const world = runner.world
  const due = Object.values(world.jobs)
    .filter(j => j.programme && j.owner === game.localId && j.endTick <= world.tick && !done.has(j.id) && !reducing.has(j.id))
  if (!due.length) { waiting = 0; return }
  // Catalogs made in an earlier session.
  const have = reducedJobs(game.products.list(KIND.CALIBRATED_CATALOG))
  const todo = due.filter(j => { if (have.has(j.id)) done.add(j.id); return !have.has(j.id) }).sort((a, b) => a.endTick - b.endTick)
  const images = game.products.list(KIND.IMAGE)
  const masters = new Map([...new Set(todo.map(j => j.structureId))].map(id => [id, mastersOf(images, id)]))
  const ready = todo.filter(j => masters.get(j.structureId))
  const without = todo.find(j => !masters.get(j.structureId))
  if (without && toldAboutMasters !== without.structureId) {
    toldAboutMasters = without.structureId
    toast(`The ${telescopeName(without.structureId)} is taking frames, but has no master bias and flat to reduce them with.`, 'info')
  }
  const now = ready.slice(0, AT_ONCE - reducing.size - mosaics.size)
  waiting = ready.length - now.length
  for (const job of now) {
    const at = setting(world, job)
    if (!at) { done.add(job.id); continue }
    const { bias, flat } = masters.get(job.structureId)!
    reducing.add(job.id)
    starsFor(job, at.instrument)
      .then(() => pipeline().run(catalog, {
        type: 'reduce', universe: world.universe, body: at.body, job, instrumentId: at.instrument.id, bias, flat,
        meta: { createdBy: game.localId, createdTick: job.endTick },
      }, workerTiles()))
      .then(({ products }) => {
        for (const p of products) game.products.put(p)
        if (!products.length) toast(`A frame of ${job.request.target} could not be matched to the sky, and is lost.`, 'bad')
      })
      .catch(err => toast(`A frame of ${job.request.target} could not be reduced: ${(err as Error).message}`, 'bad'))
      .finally(() => {
        done.add(job.id)
        reducing.delete(job.id)
        if (!reducing.size && !waiting) toast('All programme frames so far are reduced.', 'good')
      })
  }
}

export function processFinishedJobs(): void {
  const runner = game.runner
  const catalog = game.catalog
  if (!runner || !catalog || reading) return
  const world = runner.world
  sessionStart ??= world.tick
  const next = Object.values(world.jobs)
    .filter(j => !j.programme && !isMosaic(j) && j.owner === game.localId && j.endTick <= world.tick && !done.has(j.id))
    .sort((a, b) => a.endTick - b.endTick)[0]
  if (!next) return
  const at = setting(world, next)
  if (!at) { done.add(next.id); return }
  reading = next
  const restored = next.endTick <= sessionStart
  starsFor(next, at.instrument)
    .then(() => pipeline().run(catalog,
      { type: 'observe', universe: world.universe, body: at.body, job: next, instrumentId: at.instrument.id }, workerTiles()))
    .then(({ products }) => {
      for (const p of products) game.products.put(p)
      if (!restored) toast(`${capitalised(next.request.frame)} frame read out (${next.request.exposure} s)`, 'good')
    })
    .catch(err => toast(`Exposure failed: ${(err as Error).message}`, 'bad'))
    .finally(() => {
      done.add(next.id)
      reading = null
    })
}
