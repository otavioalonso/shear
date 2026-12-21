import { NOBODY, REACH, structurePosition } from '../sim/world'
import { submit } from '../sim/runner'
import { load } from '../sim/vec'
import { game, toast } from '../scene/game'

const NEAR = REACH // m: how close to the telescope you must be to use it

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


/** The nearest structure within reach that nobody owns, if any. */
function nearestUnclaimed() {
  const runner = game.runner
  const me = runner?.world.players[game.localId]
  if (!runner || !me) return null
  for (const s of Object.values(runner.world.structures)) {
    if (s.owner !== NOBODY) continue
    if (structurePosition(runner.world, s).distanceTo(load(me.pos)) <= NEAR) return s.id
  }
  return null
}

/** F: claim the abandoned telescope you are standing next to. */
export function claimNearby() {
  const runner = game.runner
  const id = nearestUnclaimed()
  if (!runner) return
  if (!id) { toast('Nothing here to claim. Follow the beacon.', 'bad'); return }
  submit(runner, { type: 'claim', player: game.localId, structureId: id }, r => toast(r.ok
    ? 'An old wide-field camera on a weathered mount. It is yours now; its beacon falls silent. The lens is filthy.'
    : `Cannot claim it: ${r.error}`, r.ok ? 'good' : 'bad'))
}

/** C: clean the optics of your telescope within reach. */
export function cleanNearby() {
  const runner = game.runner
  const id = nearestTelescope()
  if (!runner) return
  if (!id) { toast('Stand next to your telescope to clean it.', 'bad'); return }
  if (!runner.world.structures[id].condition?.dust) { toast('The lens is already clean.', 'info'); return }
  submit(runner, { type: 'clean', player: game.localId, structureId: id }, r => toast(r.ok
    ? 'You brush the dust and frost off the lens. It is clear again.'
    : `Cannot clean it: ${r.error}`, r.ok ? 'good' : 'bad'))
}
