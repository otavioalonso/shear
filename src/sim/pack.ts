import { Vector3 } from 'three'
import { corotatingVelocity, ground, toInertial, type Body } from './body'
import { factoryBoard, newRun, stepBoard, type Axis, type Board, type Run, type Senses } from './circuit'
import type { PlayerInput } from './player'
import { load, type Vec3 } from './vec'

/**
 * A jetpack: jets along three axes, sensors, and the board between them
 * (circuit.ts), which alone decides what it does. Worn, or put down on the
 * ground, where it stays on its feet with its board running, to be worked on.
 */
export interface Pack {
  board: Board
  run: Run
  /** How hard its jets push at present, −1..1 of all they have, along where you face, to your right, and up. On the ground its clamps hold it, whatever they do. */
  push: Record<Axis, number>
  /** Put down: its feet and where its board faces, body-fixed. Worn, if absent. */
  down?: { p: Vec3, facing: Vec3 }
}

export const newPack = (): Pack => ({ board: factoryBoard(), run: newRun(), push: { ahead: 0, across: 0, up: 0 } })

/** m: how near you must be to take it, or to work on it. */
export const PACK_REACH = 3
/** m: how far in front of you it is put down. */
export const PACK_AHEAD = 1.9

const _spin = new Vector3()

/** What the sticks say. */
const sticks = (i: PlayerInput): Senses['stick'] => ({ ahead: i.forward, across: i.right, up: (i.jet ? 1 : 0) - (i.down ? 1 : 0) })

/** One tick of a pack that is worn; returns its `push`. All vectors inertial, the three directions unit vectors. */
export function readPack(
  pack: Pack, input: PlayerInput, body: Body, t: number, dt: number, pos: Vector3, vel: Vector3, ahead: Vector3, across: Vector3, up: Vector3,
): Pack['push'] {
  corotatingVelocity(body, pos, _spin).negate().add(vel)
  const speed = { ahead: _spin.dot(ahead), across: _spin.dot(across), up: _spin.dot(up) }
  // The height takes looking at the ground: only for a board that wants to know. Of your boots, 1 m under your middle.
  const height = pack.board.parts.some(p => p.kind === 'height') ? Math.max(0, pos.length() - ground.radiusAt(body, t, pos) - 1) : 0
  return (pack.push = stepBoard(pack.board, pack.run, { stick: sticks(input), speed, height, wrist: !!input.wrist }, dt))
}

/** One tick of a pack on the ground: it stands still; `input` of whoever kneels at it. */
export function benchPack(pack: Pack, input: PlayerInput | null, dt: number): void {
  const stick = input ? sticks(input) : { ahead: 0, across: 0, up: 0 }
  pack.push = stepBoard(pack.board, pack.run, { stick, speed: { ahead: 0, across: 0, up: 0 }, height: 0, wrist: !!input?.wrist }, dt)
}

/** Where a pack on the ground is, inertial, at time t. */
export const packPosition = (pack: Pack, body: Body, t: number, target = new Vector3()): Vector3 | null =>
  (pack.down ? toInertial(body, t, load(pack.down.p, target), target) : null)
