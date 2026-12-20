import { Vector3 } from 'three'
import { gravityAccel } from './asteroid.js'
import { propagate } from './kepler.js'

/** Fixed simulation step. The view interpolates between steps. */
export const SIM_DT = 1 / 120

export const PLAYER_PARAMS = {
  radius: 1,           // collision sphere; its centre rides this far above the ground
  eyeOffset: 2,        // camera height above the sphere centre
  walkSpeed: 10,       // m/s
  groundAccel: 30,     // m/s², traction: how fast walking velocity changes, and landing slide braking
  jetAccel: 50 / ((4 / 3) * Math.PI), // m/s², ≈ 11.9 (old Rapier force 50 on the unit ball)
  maxClimbSpeed: 5,    // m/s, jetpack stops pushing above this vertical speed
  airAccel: 25 / ((4 / 3) * Math.PI), // m/s², ≈ 6.0, lateral jetpack thrust
  contactTolerance: 0.05, // m, gap that still counts as staying on the ground (for traction and the HUD)
}

/**
 * Player state: position and velocity of the collision-sphere centre, and
 * whether it is in contact with the ground.
 */
export function createPlayerState(body, direction, params = PLAYER_PARAMS) {
  const pos = body.terrain.surfacePoint(direction.x, direction.y, direction.z)
  pos.addScaledVector(pos.clone().normalize(), params.radius)
  return { pos, vel: new Vector3(), grounded: true }
}

export function copyPlayerState(target, source) {
  target.pos.copy(source.pos)
  target.vel.copy(source.vel)
  target.grounded = source.grounded
  return target
}

const _up = new Vector3()
const _n = new Vector3()
const _move = new Vector3()
const _left = new Vector3()
const _acc = new Vector3()
const _vT = new Vector3()
const _dv = new Vector3()

/**
 * Advance the player by one fixed step.
 *
 * input: { forward, right } in [-1, 1], jet (bool), and heading, a unit vector
 * roughly tangent to the surface that "forward" refers to.
 *
 * Walking and thrusting share one integrator (semi-implicit Euler with
 * inverse-square gravity); coasting follows the exact Kepler orbit. Momentum
 * carries across ground contact: landing keeps the along-ground velocity and
 * traction brakes it, and running over a crest fast enough leaves the ground.
 */
export function stepPlayer(state, input, body, dt = SIM_DT, params = PLAYER_PARAMS) {
  const { pos, vel } = state
  const terrain = body.terrain

  _up.copy(pos).normalize()

  // Desired move direction, flattened onto the local horizontal plane.
  _left.crossVectors(_up, input.heading).normalize()
  _move.set(0, 0, 0)
    .addScaledVector(input.heading, input.forward || 0)
    .addScaledVector(_left, -(input.right || 0))
  _move.addScaledVector(_up, -_move.dot(_up))
  const hasMove = _move.lengthSq() > 1e-12
  if (hasMove) _move.normalize()

  const jetting = !!input.jet
  const wasGrounded = state.grounded && !jetting

  if (!wasGrounded && !jetting && !hasMove) {
    // Coasting: follow the exact Kepler orbit, so long flights do not drift
    // from the predicted path.
    propagate(pos, vel, body.mu, dt)
    return resolveContact(state, body, false, false, params)
  }

  // Forces.
  gravityAccel(body, pos, _acc)
  if (jetting && vel.dot(_up) < params.maxClimbSpeed) {
    _acc.addScaledVector(_up, params.jetAccel)
  }

  if (!wasGrounded && hasMove) {
    _acc.addScaledVector(_move, params.airAccel)
  }

  vel.addScaledVector(_acc, dt)

  if (wasGrounded) {
    // Traction: steer the along-ground velocity towards the walking target,
    // limited by groundAccel. This also cancels the slope component of gravity.
    terrain.normalAt(pos, _n)
    _vT.copy(vel).addScaledVector(_n, -vel.dot(_n))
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

  return resolveContact(state, body, jetting, wasGrounded, params)
}

function resolveContact(state, body, jetting, wasGrounded, params) {
  const { pos, vel } = state
  const terrain = body.terrain
  const r = pos.length()
  const contactR = terrain.radiusAt(pos.x, pos.y, pos.z) + params.radius
  const gap = r - contactR
  _up.copy(pos).divideScalar(r)

  if (gap <= 0) {
    // Penetrating: push out along the terrain normal (pushing radially would
    // creep downhill on slopes), then drop only the into-ground velocity.
    terrain.normalAt(pos, _n)
    pos.addScaledVector(_n, -gap * _n.dot(_up))
    const r2 = pos.length()
    const c2 = terrain.radiusAt(pos.x, pos.y, pos.z) + params.radius
    if (r2 < c2) pos.multiplyScalar(c2 / r2)
    const vn = vel.dot(_n)
    if (vn < 0) vel.addScaledVector(_n, -vn)
    state.grounded = !jetting
  } else {
    // No snapping: if the ground falls away faster than gravity pulls you
    // down (a crest taken fast), you really do leave it. The tolerance only
    // keeps you grounded; landing needs real contact.
    state.grounded = wasGrounded && gap < params.contactTolerance
  }

  return state
}

/**
 * Advance the state by `frameDt` of wall time with a fixed-step accumulator.
 * Returns the interpolation factor in [0, 1) between `prev` and `state`.
 */
export function advancePlayer(stepper, frameDt, step) {
  stepper.accumulator += Math.min(frameDt, 0.25)
  let n = 0
  while (stepper.accumulator >= SIM_DT && n < 60) {
    copyPlayerState(stepper.prev, stepper.state)
    step(stepper.state)
    stepper.accumulator -= SIM_DT
    n++
  }
  if (n === 60) stepper.accumulator = 0
  return stepper.accumulator / SIM_DT
}

export function createStepper(state) {
  return {
    state,
    prev: copyPlayerState({ pos: new Vector3(), vel: new Vector3(), grounded: true }, state),
    accumulator: 0,
  }
}
