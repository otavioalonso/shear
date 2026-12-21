import { Vector3 } from 'three'
import { corotatingVelocity, ground, gravityAccel, toInertial, type Body } from './body'
import { propagate } from './kepler'
import { load, store, isFiniteVec3, type Vec3 } from './vec'

/** Fixed simulation step. Clients interpolate between steps for display. */
export const SIM_DT = 1 / 120

export const PLAYER_PARAMS = {
  radius: 1,           // collision sphere; its centre rides this far above the ground
  eyeOffset: 2,        // camera height above the sphere centre
  walkSpeed: 5,        // m/s: a lope; much faster and low gravity throws you off every bump (v²κ > g)
  groundAccel: 30,     // m/s², traction: how fast walking velocity changes, and landing slide braking
  jetAccel: 50 / ((4 / 3) * Math.PI), // m/s², ≈ 11.9 (old Rapier force 50 on the unit ball)
  maxClimbSpeed: 5,    // m/s, jetpack stops pushing above this vertical speed
  airAccel: 25 / ((4 / 3) * Math.PI), // m/s², ≈ 6.0, lateral jetpack thrust (only while the jetpack fires)
  contactTolerance: 0.05, // m, gap that still counts as staying on the ground (for traction and the HUD)
}

export type PlayerParams = typeof PLAYER_PARAMS

/**
 * A player, as plain data. Position and velocity are of the collision-sphere
 * centre, in the *inertial* frame of body `bodyId` (body.ts): a player
 * standing still moves, carried by the turning ground. `heading` is the last
 * facing direction (inertial, from input), kept so other clients can draw
 * which way they face.
 */
export interface PlayerState {
  id: string
  bodyId: string
  pos: Vec3
  vel: Vec3
  grounded: boolean
  heading: Vec3
}

/**
 * What a player controls in one tick. This is what a client sends; the
 * server sanitises it (sanitizeInput) before stepping.
 *
 * forward, right: in [-1, 1]. jet: jetpack on. heading: unit vector, roughly
 * tangent to the surface, that "forward" refers to.
 */
export interface PlayerInput {
  forward: number
  right: number
  jet: boolean
  heading: Vec3
}

/**
 * A player standing on the ground below `direction`, a direction in the
 * body-fixed frame (so a spawn point stays the same place on the body), at
 * world time t.
 */
export function createPlayer(
  id: string, body: Body, direction: Readonly<Vec3>, t = 0, params = PLAYER_PARAMS,
): PlayerState {
  const dir = load(direction).normalize()
  const pos = body.terrain.surfacePoint(dir.x, dir.y, dir.z)
  pos.addScaledVector(dir, params.radius)
  toInertial(body, t, pos, pos)
  const up = pos.clone().normalize()
  return {
    id,
    bodyId: body.id,
    pos: store(pos, [0, 0, 0]),
    vel: store(corotatingVelocity(body, pos), [0, 0, 0]),
    grounded: true,
    heading: store(defaultHeading(up), [0, 0, 0]),
  }
}

/** A heading tangent to the surface at `up` (any unit direction). */
export function defaultHeading(up: Vector3, target = new Vector3()): Vector3 {
  target.crossVectors(new Vector3(0, 1, 0), up)
  if (target.lengthSq() < 1e-6) target.crossVectors(new Vector3(1, 0, 0), up)
  return target.normalize()
}

const clamp1 = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0)

/**
 * Make an input safe to apply: clamp the axes, require a finite non-zero
 * heading (else keep the player's last one). Inputs from other machines are
 * untrusted; the simulation only ever sees sanitised input.
 */
export function sanitizeInput(input: Partial<PlayerInput> | undefined, state: PlayerState): PlayerInput {
  const h = input?.heading
  const usable = isFiniteVec3(h) && Math.hypot(h[0], h[1], h[2]) > 1e-6
  return {
    forward: clamp1(input?.forward),
    right: clamp1(input?.right),
    jet: input?.jet === true,
    heading: usable ? [h[0], h[1], h[2]] : [...state.heading],
  }
}

const _pos = new Vector3()
const _vel = new Vector3()
const _heading = new Vector3()
const _up = new Vector3()
const _n = new Vector3()
const _move = new Vector3()
const _left = new Vector3()
const _acc = new Vector3()
const _vT = new Vector3()
const _dv = new Vector3()
const _u = new Vector3()
const _vRel = new Vector3()

/**
 * Advance one player by one fixed step, in place, from world time t. The
 * input must already be sanitised.
 *
 * Everything is in the body's inertial frame. Walking, traction and landing
 * act on the velocity relative to the ground under the player, which moves
 * with the body's rotation (ω × r).
 *
 * Walking and thrusting share one integrator (semi-implicit Euler with
 * inverse-square gravity); coasting follows the exact Kepler orbit. Momentum
 * carries across ground contact: landing keeps the along-ground velocity and
 * traction brakes it, and running over a crest fast enough leaves the ground.
 */
export function stepPlayer(
  state: PlayerState, input: PlayerInput, body: Body, t: number, dt = SIM_DT, params = PLAYER_PARAMS,
): void {
  const pos = load(state.pos, _pos)
  const vel = load(state.vel, _vel)

  _up.copy(pos).normalize()

  // Heading, re-flattened onto the local horizontal plane.
  load(input.heading, _heading)
  _heading.addScaledVector(_up, -_heading.dot(_up))
  if (_heading.lengthSq() < 1e-12) defaultHeading(_up, _heading)
  _heading.normalize()
  store(_heading, state.heading)

  // Desired move direction.
  _left.crossVectors(_up, _heading).normalize()
  _move.set(0, 0, 0)
    .addScaledVector(_heading, input.forward)
    .addScaledVector(_left, -input.right)
  const hasMove = _move.lengthSq() > 1e-12
  if (hasMove) _move.normalize()

  const jetting = input.jet
  const wasGrounded = state.grounded && !jetting

  if (!wasGrounded && !jetting) {
    // Coasting (no thrust: in the air, legs and movement keys do nothing):
    // follow the exact Kepler orbit, so long flights do not drift from the
    // predicted path.
    propagate(pos, vel, body.mu, dt)
    resolveContact(state, pos, vel, body, t + dt, false, false, params)
    return
  }

  // Forces.
  gravityAccel(body, pos, _acc)
  if (jetting && vel.dot(_up) < params.maxClimbSpeed) {
    _acc.addScaledVector(_up, params.jetAccel)
  }
  if (!wasGrounded && hasMove && jetting) {
    _acc.addScaledVector(_move, params.airAccel)
  }

  vel.addScaledVector(_acc, dt)

  if (wasGrounded) {
    // Traction: steer the along-ground velocity (relative to the turning
    // ground) towards the walking target, limited by groundAccel. This also
    // cancels the slope component of gravity.
    ground.normalAt(body, t, pos, _n)
    corotatingVelocity(body, pos, _u)
    _vRel.copy(vel).sub(_u)
    _vT.copy(_vRel).addScaledVector(_n, -_vRel.dot(_n))
    _dv.set(0, 0, 0)
    if (hasMove) {
      _dv.copy(_move).addScaledVector(_n, -_move.dot(_n)).normalize()
        .multiplyScalar(params.walkSpeed)
    }
    _dv.sub(_vT)
    const maxDv = params.groundAccel * dt
    if (_dv.lengthSq() > maxDv * maxDv) _dv.setLength(maxDv)
    vel.add(_dv)
  }

  pos.addScaledVector(vel, dt)
  resolveContact(state, pos, vel, body, t + dt, jetting, wasGrounded, params)
}

function resolveContact(
  state: PlayerState, pos: Vector3, vel: Vector3, body: Body, t: number,
  jetting: boolean, wasGrounded: boolean, params: PlayerParams,
): void {
  const r = pos.length()
  const contactR = ground.radiusAt(body, t, pos) + params.radius
  const gap = r - contactR
  _up.copy(pos).divideScalar(r)

  if (gap <= 0) {
    // Penetrating: push out along the terrain normal (pushing radially would
    // creep downhill on slopes), then drop only the into-ground part of the
    // velocity relative to the ground.
    ground.normalAt(body, t, pos, _n)
    pos.addScaledVector(_n, -gap * _n.dot(_up))
    const r2 = pos.length()
    const c2 = ground.radiusAt(body, t, pos) + params.radius
    if (r2 < c2) pos.multiplyScalar(c2 / r2)
    corotatingVelocity(body, pos, _u)
    const vn = vel.dot(_n) - _u.dot(_n)
    if (vn < 0) vel.addScaledVector(_n, -vn)
    state.grounded = !jetting
  } else {
    // No snapping: if the ground falls away faster than gravity pulls you
    // down (a crest taken fast), you really do leave it. The tolerance only
    // keeps you grounded; landing needs real contact.
    state.grounded = wasGrounded && gap < params.contactTolerance
  }

  store(pos, state.pos)
  store(vel, state.vel)
}
