import { structurePosition } from '../sim/world'
import { load } from '../sim/vec'
import { game } from '../scene/game'

const NEAR = 15 // m: how close to the telescope you must be to use it

/** The local player's telescope within reach, if any. */
export function nearestTelescope() {
  const runner = game.runner
  const me = runner?.world.players[game.localId]
  if (!runner || !me) return null
  let best: { id: string, dist: number } | null = null
  for (const s of Object.values(runner.world.structures)) {
    if (s.owner !== game.localId || s.kind !== 'telescope') continue
    const d = structurePosition(runner.world, s).distanceTo(load(me.pos))
    if (!best || d < best.dist) best = { id: s.id, dist: d }
  }
  return best && best.dist <= NEAR ? best.id : null
}

