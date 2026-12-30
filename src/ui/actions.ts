import { NOBODY, atSite, atTelescope, bodyOf, isIndoors, nearPack, structurePosition, worldTime } from '../sim/world'
import { packPosition } from '../sim/pack'
import { instruments } from '../content/registry'
import { toInertial } from '../sim/body'
import { MOSAIC_REQUIRES } from '../sim/derelict'
import type { Instrument } from '../sim/optics/instrument'
import { FIXTURE_REACH, toFixed, type Fixture } from '../sim/observatory'
import { submit } from '../sim/runner'
import { load } from '../sim/vec'
import { game, toast, ui, uiChanged } from '../scene/game'
import { click, clunk } from '../scene/sound'

/**
 * The local player's telescope within reach, if any: next to it, or anywhere
 * in its building with the power on (the control room drives the mount, the
 * dome and the focuser).
 */
export function nearestTelescope() {
  const runner = game.runner
  const me = runner?.world.players[game.localId]
  if (!runner || !me) return null
  let best: { id: string, dist: number } | null = null
  for (const s of Object.values(runner.world.structures)) {
    if (s.owner !== game.localId || s.kind !== 'telescope') continue
    if (s.building?.powered && isIndoors(runner.world, s, game.localId)) return s.id
    if (!atTelescope(runner.world, s, game.localId)) continue
    const d = structurePosition(runner.world, s).distanceTo(load(me.pos))
    if (!best || d < best.dist) best = { id: s.id, dist: d }
  }
  return best?.id ?? null
}

/** The nearest structure within reach that nobody owns, if any. */
function nearestUnclaimed() {
  const runner = game.runner
  const me = runner?.world.players[game.localId]
  if (!runner || !me) return null
  for (const s of Object.values(runner.world.structures)) {
    if (s.owner === NOBODY && atSite(runner.world, s, game.localId)) return s.id
  }
  return null
}

/** F: claim the abandoned observatory you are at. */
export function claimNearby() {
  const runner = game.runner
  const id = nearestUnclaimed()
  if (!runner) return
  if (!id) { toast('Nothing here to claim. Follow the beacon.', 'bad'); return }
  const small = runner.world.structures[id].building?.plan === 'small'
  submit(runner, { type: 'claim', player: game.localId, structureId: id }, r => toast(r.ok
    ? small ? 'The lock turns. A 0.9-metre telescope under its covers, waiting for someone who can use it.'
      : 'A four-metre telescope in its dome, long dark. It is yours now; the beacon falls silent.'
    : r.error === 'it is locked' ? 'Locked. A note on the door: "Observers only. Finish your First Light."'
      : `Cannot claim it: ${r.error}`, r.ok ? 'good' : 'bad'))
}

/** C: clean the optics of your telescope within reach. */
export function cleanNearby() {
  const runner = game.runner
  const id = nearestTelescope()
  if (!runner) return
  if (!id || !atTelescope(runner.world, runner.world.structures[id], game.localId)) {
    toast('Go up to the observing floor, by the telescope, to clean it.', 'bad')
    return
  }
  if (!runner.world.structures[id].condition?.dust) { toast('The mirror is already clean.', 'info'); return }
  submit(runner, { type: 'clean', player: game.localId, structureId: id }, r => toast(r.ok
    ? 'You sweep the great mirror with a jet of carbon-dioxide snow. Dust and frost lift off; it is bright again.'
    : `Cannot clean it: ${r.error}`, r.ok ? 'good' : 'bad'))
}

/** The camera that could go on the telescope you stand at, in place of the one that is on; null if there is no other. */
function otherCamera(): { structureId: string, instrument: Instrument } | null {
  const runner = game.runner
  const id = nearestTelescope()
  if (!runner || !id || !atTelescope(runner.world, runner.world.structures[id], game.localId)) return null
  const s = runner.world.structures[id]
  const instrument = instruments.get(s.cameras?.find(c => c !== s.instrumentId) ?? '')
  return instrument ? { structureId: id, instrument } : null
}

/** X: put the other camera on the telescope. */
export function swapCamera() {
  const runner = game.runner
  const other = otherCamera()
  if (!runner) return
  if (!other) { toast('Go up to the observing floor, by the great telescope, to change its camera.', 'bad'); return }
  const mosaic = !!other.instrument.chips
  submit(runner, { type: 'mount-camera', player: game.localId, structureId: other.structureId, instrumentId: other.instrument.id }, r => toast(r.ok
    ? mosaic ? 'The crane lifts the old camera out of the cage and the mosaic in: four detectors, four filters, a field as wide as the full Moon from Earth.'
      : 'The old camera is back in the cage, and the mosaic in its crate.'
    : r.error === 'learn the old camera first' ? 'A camera four chips wide, still in its crate. Finish First Light with the old one before you trust yourself with it.'
      : `Cannot change the camera: ${r.error}`, r.ok ? 'good' : 'bad'))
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

/** Is your jetpack on the ground, within reach? */
export const packNearby = (): boolean => !!game.runner && nearPack(game.runner.world, game.localId)

/** G: put your jetpack down in front of you, or on your back again. */
export function swapPack() {
  const runner = game.runner, me = runner?.world.players[game.localId], pack = runner?.world.packs[game.localId]
  if (!runner || !me || !pack) return
  if ((pack.down || pack.out) && !packNearby()) {
    const body = bodyOf(runner.world, me.bodyId), d = packPosition(pack, body, worldTime(runner.world))!.distanceTo(load(me.pos))
    toast(`Your jetpack is ${d < 1000 ? `${d.toFixed(0)} m` : `${(d / 1000).toFixed(1)} km`} away. ${pack.out ? 'R calls it back.' : 'Look for its lamp.'}`, 'info')
    return
  }
  const chip = pack.holds
  submit(runner, { type: pack.down || pack.out ? 'take-pack' : 'drop-pack', player: game.localId }, r => (r.ok ? (clunk(), chip && toast('You have the chip.', 'good')) : toast(r.error === 'stand on the ground first' ? 'Stand still on the ground to take it off.' : `Cannot: ${r.error}`, 'bad')))
}

/** Kneel at your jetpack, to work on its board; or get up again. */
export function kneel(on: boolean) {
  ui.board = on
  if (on && document.pointerLockElement) document.exitPointerLock()
  uiChanged()
}

/** Off it goes, to do what its tiles say; you stand up to watch. */
export function sendPack() {
  if (!game.runner) return
  submit(game.runner, { type: 'send-pack', player: game.localId }, r => {
    if (!r.ok) { toast(`Cannot: ${r.error}`, 'bad'); return }
    clunk()
    play()
    kneel(false)
  })
}

/** R: back to where it set out; and if you are still there, you kneel at it again. */
export function recallPack() {
  const pack = game.runner?.world.packs[game.localId]
  if (!pack?.out) return
  const chip = pack.holds, near = packNearby()
  submit(game.runner!, { type: 'return-pack', player: game.localId }, r => {
    if (!r.ok) return
    clunk()
    if (chip) toast(near ? 'You have the chip.' : 'It is back. The chip slipped from its claw on the way.', near ? 'good' : 'info')
    if (packNearby()) kneel(true)
  })
}

/** T: a pulse for its TAP pad, by radio. */
export function tap() {
  if (!game.runner) return
  submit(game.runner, { type: 'touch-pad', player: game.localId, pad: 'tap' }, r => {
    if (r.ok) click(1500)
    else toast(game.runner?.world.packs[game.localId]?.down ? 'Its tiles lie still until you kneel at it, or send it off.' : 'Its tiles lie still: B, the switch on your wrist, wakes them.', 'info')
  })
}

/** What E would do here, for a prompt; null if nothing. */
export function interactPrompt(): string | null {
  const near = nearestFixture()
  const pack = game.runner?.world.packs[game.localId]
  if (!near && pack?.out) return packNearby() ? (pack.holds ? 'G: take the chip, and the jetpack' : 'G: catch it   ·   R: call it back') : null
  if (!near && packNearby()) return 'E: work on its board   ·   G: put it on'
  if (!near) {
    const other = otherCamera()
    const known = (game.runner?.world.knowledge[game.localId] ?? [])
    return other && MOSAIC_REQUIRES.every(k => known.includes(k)) ? `X: mount the ${other.instrument.chips ? 'mosaic' : 'old'} camera` : null
  }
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
