import { Vector3 } from 'three'
import { corotatingVelocity, ground, toInertial, type Body } from './body'
import { factoryBoard, newRun, stepBoard, type Axis, type Board, type Run, type Senses } from './circuit'
import type { PlayerInput } from './player'
import { newTiles, run, stepTiles, type Feel, type Order, type Tiles } from './tiles'
import { load, type Vec3 } from './vec'

/**
 * A jetpack: jets along three axes, sensors, and the board between them
 * (circuit.ts), which alone decides what it does. Worn, or put down on the
 * ground, where it stays on its feet with its board running, to be worked on.
 * Or sent off alone: then the sheet of tiles on the board's other side
 * (tiles.ts) holds the sticks in your place, and the board flies it as ever.
 */
export interface Pack {
  board: Board
  run: Run
  /** How hard its jets push at present, −1..1 of all they have, along where you face, to your right, and up. On the ground its clamps hold it, whatever they do. */
  push: Record<Axis, number>
  /** Put down: its feet and where its board faces, body-fixed. Worn, if absent. */
  down?: { p: Vec3, facing: Vec3 }
  /** The tiles on the other side of the board. */
  tiles: Tiles
  /** How far the tiles' orders still have to take it, m. */
  owed: Record<Axis, number>
  /** Off on its own (lone-pack.ts): its middle and velocity, inertial; the way it faces and where it set out from, body-fixed. */
  out?: { pos: Vec3, vel: Vec3, ahead: Vec3, from: { p: Vec3, facing: Vec3 } }
  /** What its claw holds: a thing of the world. */
  holds?: string
  /** How often it was sent off. */
  sent: number
}

export const newPack = (): Pack => ({
  board: factoryBoard(), run: newRun(), push: { ahead: 0, across: 0, up: 0 }, tiles: newTiles(), owed: { ahead: 0, across: 0, up: 0 }, sent: 0,
})

/**
 * What a pulse is worth: the stick is held for half a second as far as
 * takes the factory's board to 2 m/s (its sticks go to 40 m/s along the
 * ground and 20 m/s up and down), so 1 m. On another board it comes to
 * something else: the tiles move sticks, not the pack.
 */
export const PULSE = { metres: 1, speed: 2, full: { ahead: 40, across: 40, up: 20 } as Record<Axis, number>, most: 3 }
/** m: the ground gate opens with ground this close under its feet, the wall gate with something this close to its side. */
export const NEAR_GROUND = 1.2
export const NEAR_WALL = 1

const MOVES: Partial<Record<Order, [Axis, 1 | -1]>> = { up: ['up', 1], down: ['up', -1], ahead: ['ahead', 1], back: ['ahead', -1], right: ['across', 1], left: ['across', -1] }

/** One tick of its tiles: running or not, what they hear; true if they close the claw. */
export function runTiles(pack: Pack, on: boolean, feel: () => Feel): boolean {
  if (!on && pack.tiles.on) pack.owed = { ahead: 0, across: 0, up: 0 }
  run(pack.tiles, on)
  let grab = false
  for (const order of stepTiles(pack.tiles, feel)) {
    const move = MOVES[order]
    // Orders wait for each other, but not without end.
    if (move) pack.owed[move[0]] = Math.max(-PULSE.most, Math.min(PULSE.most, pack.owed[move[0]] + move[1] * PULSE.metres))
    else grab = true
  }
  return grab
}

/** How the tiles hold the sticks for this tick, which is taken off what they owe. */
export function orderedSticks(pack: Pack, dt: number): Senses['stick'] {
  const stick = { ahead: 0, across: 0, up: 0 }
  for (const a of ['ahead', 'across', 'up'] as const) {
    const owed = pack.owed[a], step = Math.min(Math.abs(owed), PULSE.speed * dt)
    if (!step) continue
    stick[a] = (Math.sign(owed) * step) / dt / PULSE.full[a]
    pack.owed[a] = Math.abs(owed) - step < 1e-9 ? 0 : owed - Math.sign(owed) * step
  }
  return stick
}

/** m: how near you must be to take it, or to work on it. */
export const PACK_REACH = 3
/** m: how far in front of you it is put down. */
export const PACK_AHEAD = 1.9

const _spin = new Vector3()

const clamp1 = (x: number) => Math.max(-1, Math.min(1, x))
/** What the sticks say: your hands and the tiles both hold them. */
const sticks = (i: PlayerInput | null, o: Senses['stick']): Senses['stick'] =>
  ({ ahead: clamp1((i?.forward ?? 0) + o.ahead), across: clamp1((i?.right ?? 0) + o.across), up: clamp1((i?.jet ? 1 : 0) - (i?.down ? 1 : 0) + o.up) })

/** One tick of a pack in flight, worn (`input`: whoever wears it) or alone (null); returns its `push`. `foot`: how far under `pos` its lowest point is, m. All vectors inertial, the three directions unit vectors. */
export function readPack(
  pack: Pack, input: PlayerInput | null, body: Body, t: number, dt: number, pos: Vector3, vel: Vector3, ahead: Vector3, across: Vector3, up: Vector3, foot = 1,
): Pack['push'] {
  corotatingVelocity(body, pos, _spin).negate().add(vel)
  const speed = { ahead: _spin.dot(ahead), across: _spin.dot(across), up: _spin.dot(up) }
  // The height takes looking at the ground: only for a board that wants to know. Of your boots, 1 m under your middle, or its feet.
  const height = pack.board.parts.some(p => p.kind === 'height') ? Math.max(0, pos.length() - ground.radiusAt(body, t, pos) - foot) : 0
  return (pack.push = stepBoard(pack.board, pack.run, { stick: sticks(input, orderedSticks(pack, dt)), speed, height, wrist: !!input?.wrist }, dt))
}

/** One tick of a pack on the ground: it stands still; `input` of whoever kneels at it. */
export function benchPack(pack: Pack, input: PlayerInput | null, dt: number): void {
  const stick = sticks(input, orderedSticks(pack, dt))
  pack.push = stepBoard(pack.board, pack.run, { stick, speed: { ahead: 0, across: 0, up: 0 }, height: 0, wrist: !!input?.wrist }, dt)
}

/** Where a pack that is not worn is, inertial, at time t. */
export const packPosition = (pack: Pack, body: Body, t: number, target = new Vector3()): Vector3 | null =>
  (pack.out ? load(pack.out.pos, target) : pack.down ? toInertial(body, t, load(pack.down.p, target), target) : null)
