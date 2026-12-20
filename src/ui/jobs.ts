import { instruments } from '../content/registry'
import { observationProduct } from '../sim/pipeline/observe'
import { bodyOf } from '../sim/world'
import { game, toast } from '../scene/game'

/**
 * Turns finished observation jobs into raw images. An image is a pure
 * function of its job, so nothing but the job needs saving: after a reload
 * the frames are simply computed again.
 */
const done = new Set<string>()
let busy = false

export function processFinishedJobs(): void {
  const runner = game.runner
  const sky = game.sky
  if (!runner || !sky || busy) return
  const world = runner.world
  const next = Object.values(world.jobs)
    .filter(j => j.owner === game.localId && j.endTick <= world.tick && !done.has(j.id))
    .sort((a, b) => a.endTick - b.endTick)[0]
  if (!next) return
  const structure = world.structures[next.structureId]
  const instrument = structure?.instrumentId ? instruments.get(structure.instrumentId) : undefined
  if (!structure || !instrument) { done.add(next.id); return }
  busy = true
  // Let the frame that shows the toast render first; synthesis takes a moment.
  window.setTimeout(() => {
    try {
      const product = observationProduct(world.universe, bodyOf(world, structure.bodyId), next, instrument, sky)
      game.products.put(product)
      toast(`${next.request.frame[0].toUpperCase()}${next.request.frame.slice(1)} frame read out (${next.request.exposure} s)`, 'good')
    } catch (err) {
      toast(`Exposure failed: ${(err as Error).message}`, 'bad')
    } finally {
      done.add(next.id)
      busy = false
    }
  }, 30)
}
