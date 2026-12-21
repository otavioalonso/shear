import { instruments } from '../content/registry'
import type { Job } from '../sim/world'
import { game, toast } from '../scene/game'
import { pipeline } from '../workers/client'
import { prefetchStars, workerTiles } from '../scene/skyData'
import { DEG } from '../sim/astro/constants'
import { pixelScale } from '../sim/optics/instrument'

/**
 * Turns finished observation jobs into raw images, in a pipeline worker so
 * the frame rate holds while a frame is read out. An image is a pure
 * function of its job, so nothing but the job needs saving: after a reload
 * the frames are simply computed again (and so are not kept in IndexedDB,
 * see scene/game.ts).
 */
const done = new Set<string>()
let reading: Job | null = null
/** The world tick when this page first looked: jobs that ended before were read out in an earlier session. */
let sessionStart: number | null = null

const capitalised = (s: string) => s[0].toUpperCase() + s.slice(1)

/** What the camera is doing after an exposure, for a status line; null when idle. */
export function readoutStatus(): string | null {
  if (!reading) return null
  if (sessionStart !== null && reading.endTick <= sessionStart) return 'Restoring raw frames from your saved exposures…'
  return `Reading out ${reading.request.frame} frame…`
}

export function processFinishedJobs(): void {
  const runner = game.runner
  const catalog = game.catalog
  if (!runner || !catalog || reading) return
  const world = runner.world
  sessionStart ??= world.tick
  const next = Object.values(world.jobs)
    .filter(j => j.owner === game.localId && j.endTick <= world.tick && !done.has(j.id))
    .sort((a, b) => a.endTick - b.endTick)[0]
  if (!next) return
  const structure = world.structures[next.structureId]
  const body = structure && world.bodies[structure.bodyId]
  const instrument = structure?.instrumentId ? instruments.get(structure.instrumentId) : undefined
  if (!structure || !body || !instrument) { done.add(next.id); return }
  reading = next
  const restored = next.endTick <= sessionStart
  // The field (with room for the mount's pointing error) must have its real
  // stars loaded before the frame is made, or simulated ones stand in.
  const { nx, ny } = instrument.detector
  const radius = 0.5 * Math.hypot(nx, ny) * pixelScale(instrument) + 5 * instrument.pointingError * DEG
  prefetchStars({ ra: next.request.ra * DEG, dec: next.request.dec * DEG, radius, magLimit: 99 })
    .then(() => pipeline().run(catalog,
      { type: 'observe', universe: world.universe, body, job: next, instrumentId: instrument.id }, workerTiles()))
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
