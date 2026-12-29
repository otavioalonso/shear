import { Vector3 } from 'three'
import { corotatingVelocity, ground, gravityAccel, toBodyFixed, toInertial, type Body } from './body'
import type { Building } from './observatory'
import { NEAR_GROUND, NEAR_WALL, readPack, type Pack } from './pack'
import { PLAYER_PARAMS, collideBoulders, collideBuildings, type PlayerState, type SlitOf } from './player'
import type { Feel } from './tiles'
import { load, store } from './vec'

/**
 * A jetpack on its own: the tiles hold its sticks, its board drives its
 * jets, and it falls, bumps and slides like anything else.
 *
 * Its jets are throttled to push it as they push you both, 12 m/s² at most:
 * without you it is a fraction of the mass, and flat out they would throw it
 * about. Left out: turning (gyros keep it upright and facing the way it set
 * out) and friction (its feet are skids, and the factory's board brakes).
 */

/** The ball it bumps into things with, m: half its width across the jets. */
export const PACK_RADIUS = 0.45
const SIZE = { ...PLAYER_PARAMS, radius: PACK_RADIUS }

const _pos = new Vector3(), _vel = new Vector3(), _up = new Vector3(), _ahead = new Vector3(), _right = new Vector3(), _acc = new Vector3()
const _n = new Vector3(), _u = new Vector3(), _probe = new Vector3(), _fixed = new Vector3()

/** Off its feet, from where it stands. */
export function launch(pack: Pack, body: Body, t: number): void {
  const from = pack.down!
  load(from.p, _fixed)
  _up.copy(_fixed).normalize()
  toInertial(body, t, _fixed.addScaledVector(_up, PACK_RADIUS), _pos)
  pack.out = { pos: store(_pos, [0, 0, 0]), vel: store(corotatingVelocity(body, _pos, _vel), [0, 0, 0]), ahead: [-from.facing[0], -from.facing[1], -from.facing[2]], from }
  pack.sent++
  // Its tiles begin from the start, whatever they were at.
  pack.tiles.on = false
  pack.owed = { ahead: 0, across: 0, up: 0 }
  delete pack.down
}

/** One tick of its flight, in place, from world time t. */
export function flyPack(pack: Pack, body: Body, t: number, dt: number, buildings: readonly Building[], slitOf: SlitOf): void {
  const out = pack.out!
  load(out.pos, _pos)
  load(out.vel, _vel)
  _up.copy(_pos).normalize()
  facing(out, body, t)
  const push = readPack(pack, null, body, t, dt, _pos, _vel, _ahead, _right, _up, PACK_RADIUS), { jetAccel } = PLAYER_PARAMS
  gravityAccel(body, _pos, _acc)
    .addScaledVector(_ahead, push.ahead * jetAccel).addScaledVector(_right, push.across * jetAccel).addScaledVector(_up, push.up * jetAccel)
  _vel.addScaledVector(_acc, dt)
  _pos.addScaledVector(_vel, dt)
  t += dt
  // The ground: out of it, and no further in.
  const least = ground.radiusAt(body, t, _pos) + PACK_RADIUS
  if (_pos.length() < least) {
    _pos.setLength(least)
    ground.normalAt(body, t, _pos, _n)
    corotatingVelocity(body, _pos, _u)
    const into = _vel.dot(_n) - _u.dot(_n)
    if (into < 0) _vel.addScaledVector(_n, -into)
  }
  collideBuildings(_pos, _vel, body, t, buildings, slitOf, PACK_RADIUS)
  collideBoulders(_pos, _vel, body, t, SIZE)
  store(_pos, out.pos)
  store(_vel, out.vel)
}

/** The way it faces, level, and what is to its right: in _ahead and _right. */
function facing(out: NonNullable<Pack['out']>, body: Body, t: number): void {
  toInertial(body, t, load(out.ahead, _ahead), _ahead)
  _ahead.addScaledVector(_up, -_ahead.dot(_up)).normalize()
  _right.crossVectors(_ahead, _up)
}

/** m between the points at which it feels its way ahead or down. */
const FEELER = 0.1

/** Is there something solid within `reach` of `pos` that way: the ground, or a building? (Boulders it does not feel.) */
function meets(pos: Vector3, dir: Vector3, reach: number, body: Body, t: number, buildings: readonly Building[], slitOf: SlitOf): boolean {
  for (let d = 0; d <= reach + 1e-9; d += FEELER) {
    _probe.copy(pos).addScaledVector(dir, d)
    if (_probe.length() < ground.radiusAt(body, t, _probe)) return true
    if (touching(_probe, body, t, buildings, slitOf)) return true
  }
  return false
}
const _was = new Vector3(), _v = new Vector3()
/** A feeler's tip, a ball of 5 cm: moved out of a building if it is in one. */
function touching(p: Vector3, body: Body, t: number, buildings: readonly Building[], slitOf: SlitOf): boolean {
  _was.copy(p)
  collideBuildings(p, _v.set(0, 0, 0), body, t, buildings, slitOf, FEELER / 2)
  return _was.distanceToSquared(p) > 1e-12
}

const _downward = new Vector3()
/** What a jetpack on its own feels now. */
export function senseLone(pack: Pack, body: Body, t: number, buildings: readonly Building[], slitOf: SlitOf): Feel {
  load(pack.out!.pos, _pos)
  _up.copy(_pos).normalize()
  facing(pack.out!, body, t)
  return {
    ground: meets(_pos, _downward.copy(_up).negate(), PACK_RADIUS + NEAR_GROUND, body, t, buildings, slitOf),
    wall: meets(_pos, _ahead, PACK_RADIUS + NEAR_WALL, body, t, buildings, slitOf),
    holding: !!pack.holds,
  }
}

/** And on your back: under your boots, and in front of you. */
export function senseWorn(p: PlayerState, body: Body, t: number, buildings: readonly Building[], slitOf: SlitOf): Feel {
  load(p.pos, _pos)
  _up.copy(_pos).normalize()
  load(p.heading, _ahead)
  const r = PLAYER_PARAMS.radius
  return {
    ground: meets(_pos, _downward.copy(_up).negate(), r + NEAR_GROUND, body, t, buildings, slitOf),
    wall: meets(_pos, _ahead, r + NEAR_WALL, body, t, buildings, slitOf),
    holding: false,
  }
}

/** Where its middle is, body-fixed. */
export const lonePosition = (pack: Pack, body: Body, t: number, target = new Vector3()): Vector3 | null =>
  (pack.out ? toBodyFixed(body, t, load(pack.out.pos, target), target) : null)
