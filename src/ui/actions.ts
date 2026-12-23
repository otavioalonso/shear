import { NOBODY, REACH, bodyOf, isIndoors, structurePosition, worldTime } from '../sim/world'
import { toInertial } from '../sim/body'
import { FIXTURE_REACH, toFixed, type Fixture } from '../sim/observatory'
import { submit } from '../sim/runner'
import { load } from '../sim/vec'
import { game, toast, ui, uiChanged } from '../scene/game'

const NEAR = REACH // m: how close to the telescope you must be to use it

/**
 * The local player's telescope within reach, if any: next to it, or in its
 * control room with the power on (the room drives the mount and focuser).
 */
export function nearestTelescope() {
  const runner = game.runner
  const me = runner?.world.players[game.localId]
  if (!runner || !me) return null
  let best: { id: string, dist: number } | null = null
  for (const s of Object.values(runner.world.structures)) {
    if (s.owner !== game.localId || s.kind !== 'telescope') continue
    if (s.building?.powered && isIndoors(runner.world, s, game.localId)) return s.id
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

/** The fixture (breaker, console) within arm's reach of the local player, if any. */
export function nearestFixture(): { structureId: string, fixture: Fixture, powered: boolean } | null {
  const runner = game.runner
  const me = runner?.world.players[game.localId]
  if (!runner || !me) return null
  const world = runner.world
  let best: { structureId: string, fixture: Fixture, powered: boolean, d: number } | null = null
  for (const s of Object.values(world.structures)) {
    const b = s.building
    if (!b || s.bodyId !== me.bodyId) continue
    const body = bodyOf(world, s.bodyId)
    for (const f of b.fixtures) {
      if (f.kind !== 'breaker' && f.kind !== 'console') continue
      const d = toInertial(body, worldTime(world), toFixed(b, f.p)).distanceTo(load(me.pos))
      if (d <= FIXTURE_REACH && (!best || d < best.d)) best = { structureId: s.id, fixture: f, powered: b.powered, d }
    }
  }
  return best && { structureId: best.structureId, fixture: best.fixture, powered: best.powered }
}

/** What E would do here, for a prompt; null if nothing. */
export function interactPrompt(): string | null {
  const near = nearestFixture()
  if (!near) return null
  if (near.fixture.kind === 'breaker') return near.powered ? 'Main breaker: on' : 'E: throw the main breaker'
  return near.powered ? 'E: sit at the console' : 'The console is dark'
}

/** E: use what is in front of you. Returns the console to sit at, if that is what is here. */
export function interact(): { structureId: string, consoleId: string } | null {
  const runner = game.runner
  const near = nearestFixture()
  if (!runner || !near) return null
  if (near.fixture.kind === 'breaker') {
    if (near.powered) { toast('The power is already on.', 'info'); return null }
    submit(runner, { type: 'power', player: game.localId, structureId: near.structureId }, r => toast(r.ok
      ? 'The breaker clunks over. Fans spin up, lamps flicker on, and one by one the screens wake.'
      : r.error === 'not yours' ? 'Claim the telescope outside first (F, next to it).' : `Nothing happens: ${r.error}`,
    r.ok ? 'good' : 'bad'))
    return null
  }
  if (!near.powered) { toast('The screens are dark. The breaker is by the door.', 'bad'); return null }
  return { structureId: near.structureId, consoleId: near.fixture.id }
}

/** Back into the world from a menu: close it and take the mouse for looking. */
export function play() {
  ui.menu = null
  uiChanged()
  const canvas = document.querySelector('.planet-canvas canvas') as HTMLCanvasElement | null
  // The browser may refuse without a click; a click on the view will do it.
  canvas?.requestPointerLock?.()?.catch?.(() => {})
}
