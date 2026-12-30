import { Vector3 } from 'three'
import { corotatingVelocity, ground, gravityAccel, toBodyFixed, toInertial, type Body } from './body'
import { bouldersNear, type Boulder } from './boulders'
import { propagate } from './kepler'
import { outerRadius, toFixed, toLocal, type Building } from './observatory'
import { eachContact } from './solids'
import { readPack, type Pack } from './pack'
import { load, store, isFiniteVec3, type Vec3 } from './vec'

/** Fixed simulation step. Clients interpolate between steps for display. */
export const SIM_DT = 1 / 120

export const PLAYER_PARAMS = {
  radius: 1,           // collision sphere; its centre rides this far above the ground
  eyeOffset: 0.7,      // camera height above the sphere centre: eyes 1.7 m above the ground
  walkSpeed: 5,        // m/s: a lope; much faster and low gravity throws you off every bump (v²κ > g)
  groundAccel: 30,     // m/s², traction: how fast walking velocity changes, and landing slide braking
  jetAccel: 12,        // m/s², what the jetpack's jets can do along each of its three axes (pack.ts)
  gripSpeed: 6,        // m/s, over the ground: up to this the suit holds your boots to it (its jets press down as you walk)
  gripReach: 0.4,      // m: how far down a bent knee and those jets find the ground again within one step
  landingReach: 3,     // m: thrown higher than this while skidding, the landing is off and you are in flight again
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
  /** The jetpack has fired since this player left the ground (so the movement keys steer it). */
  flying?: boolean
  /** Has come down from a flight (not a hop off a bump) and is still skidding to a stop (absent: not). */
  landing?: true
}

/**
 * What a player controls in one tick. This is what a client sends; the
 * server sanitises it (sanitizeInput) before stepping.
 *
 * forward, right: in [-1, 1]. jet: jetpack up; down: jetpack down. On your
 * feet they walk you; in flight they move the jetpack's sticks, and what
 * that does is up to its board (pack.ts). heading: unit vector, roughly
 * tangent to the surface, that "forward" refers to.
 */
export interface PlayerInput {
  forward: number
  right: number
  jet: boolean
  /** Jetpack thrust towards the ground (in the air only). */
  down?: boolean
  /** The switch on your wrist, for a board that has a use for it. */
  wrist?: boolean
  /** Kneeling at the jetpack on the ground: you stay put, and your hands move its sticks. */
  hold?: boolean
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
    ...(input?.down === true ? { down: true } : {}),
    ...(input?.wrist === true ? { wrist: true } : {}),
    ...(input?.hold === true ? { hold: true } : {}),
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
const _right = new Vector3()

/**
 * Advance one player by one fixed step, in place, from world time t. The
 * input must already be sanitised.
 *
 * Everything is in the body's inertial frame. Walking, traction and landing
 * act on the velocity relative to the ground under the player, which moves
 * with the body's rotation (ω × r).
 *
 * Walking and thrusting share one integrator (semi-implicit Euler with
 * inverse-square gravity); coasting follows the exact Kepler orbit. How the
 * jets push is worked out by the board of the jetpack you wear, `pack`
 * (without one you have only your legs). Momentum
 * carries across ground contact: landing keeps the along-ground velocity and
 * traction brakes it, and running over a crest fast enough leaves the ground.
 *
 * Landing is meant to end on the ground. Left to gravity alone, a slide at
 * 40 m/s is thrown by the first bump: a 10° slope turns it into 7 m/s
 * upwards, v² / 2g = 40 m high here. So from touchdown until you are slow
 * enough to walk, bent knees take up what the ground rises and falls, and
 * the suit's own jets press you down (jetAccel, 20 times gravity) if it still
 * throws you off. Taking off again takes you out of it.
 */
export function stepPlayer(
  state: PlayerState, input: PlayerInput, body: Body, t: number, dt = SIM_DT, params = PLAYER_PARAMS,
  buildings: readonly Building[] = [], slitOf: SlitOf = noSlit, pack?: Pack,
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
  _right.copy(_left).negate()
  _move.set(0, 0, 0)
  if (!input.hold) _move.addScaledVector(_heading, input.forward).addScaledVector(_right, input.right)
  const hasMove = _move.lengthSq() > 1e-12
  if (hasMove) _move.normalize()

  const asksUp = input.jet || (!!pack && pack.owed.up > 0)
  const push = pack && !pack.down && !pack.out ? readPack(pack, input, body, t, dt, pos, vel, _heading, _right, _up) : null
  gravityAccel(body, pos, _acc)
  // A switch in the boots keeps the jets off while you stand, until you (or
  // the tiles, pack.ts) ask to go up and they can lift you. A hop off a bump is not flying either:
  // there the keys do nothing (legs cannot push on air), so holding forward
  // over rough ground does not run away with you.
  const jetting = !!push && asksUp && !input.hold && push.up * params.jetAccel > _acc.length()
  if (jetting) delete state.landing
  const wasGrounded = state.grounded && !jetting
  if (wasGrounded) state.flying = false
  else if (push && !state.landing && (jetting || input.down)) state.flying = true
  const jets = !wasGrounded && state.flying === true && !state.landing ? push : null
  if (pack && push && !jets) push.ahead = push.across = push.up = 0
  const downThrust = !wasGrounded && !!state.landing
  // Under a ten-thousandth of their force the valves are shut.
  const thrusting = downThrust || (!!jets && Math.max(Math.abs(jets.ahead), Math.abs(jets.across), Math.abs(jets.up)) > 1e-4)

  if (!wasGrounded && !thrusting) {
    // Coasting (no thrust): follow the exact Kepler orbit, so long flights
    // do not drift from the predicted path.
    propagate(pos, vel, body.mu, dt)
    resolveContact(state, pos, vel, body, t + dt, false, false, params, buildings, slitOf)
    return
  }

  // Forces.
  if (jets) {
    _acc.addScaledVector(_heading, jets.ahead * params.jetAccel).addScaledVector(_right, jets.across * params.jetAccel)
      .addScaledVector(_up, jets.up * params.jetAccel)
  }
  if (downThrust) _acc.addScaledVector(_up, -params.jetAccel)

  vel.addScaledVector(_acc, dt)

  if (wasGrounded) {
    // Traction: steer the along-ground velocity (relative to the turning
    // ground) towards the walking target, limited by groundAccel. This also
    // cancels the slope component of gravity.
    // On a floor, walk along the floor; else along the terrain.
    if (!buildingSupport(pos, body, t, buildings, slitOf, params.radius + params.contactTolerance, _n)) ground.normalAt(body, t, pos, _n)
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
  resolveContact(state, pos, vel, body, t + dt, jetting, wasGrounded, params, buildings, slitOf)
}

function resolveContact(
  state: PlayerState, pos: Vector3, vel: Vector3, body: Body, t: number,
  jetting: boolean, wasGrounded: boolean, params: PlayerParams, buildings: readonly Building[], slitOf: SlitOf,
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
    if (state.flying && !jetting) state.landing = true
  } else if (wasGrounded && !jetting && gap < params.gripReach && !atBuilding(pos, body, t, buildings) && gripped(pos, vel, body, t, state.landing ? Infinity : params.gripSpeed)) {
    // On foot, you keep your footing. Left to gravity alone (0.6 m/s²) a
    // walker would sail off every bump with v²κ > g, a crest of 40 m radius;
    // knees and the suit's jets press you down, on ground no steeper than 45°.
    pos.multiplyScalar(contactR / r)
    corotatingVelocity(body, pos, _u)
    vel.addScaledVector(_n, -(vel.dot(_n) - _u.dot(_n)))
    state.grounded = true
  } else {
    // Any faster and nothing holds you: if the ground falls away faster than
    // gravity pulls you down (a crest taken at a run), you really do leave it.
    // The tolerance only keeps you grounded; landing needs real contact.
    state.grounded = wasGrounded && gap < params.contactTolerance
  }

  // Buildings: floors to stand on, walls to stop you.
  if (collideBuildings(pos, vel, body, t, buildings, slitOf, params.radius)) state.grounded = !jetting
  else if (wasGrounded && buildingSupport(pos, body, t, buildings, slitOf, params.radius + params.contactTolerance)) {
    state.grounded = !jetting
  } else if (wasGrounded && !state.grounded && keepFooting(pos, vel, body, t, buildings, slitOf, params.radius)) {
    state.grounded = true
  }

  if (gap < BOULDER_REACH && collideBoulders(pos, vel, body, t, params)) state.grounded = !jetting

  if (state.landing) {
    if (gap > params.landingReach) { delete state.landing; state.flying = true }
    else if (state.grounded && _vRel.copy(vel).sub(corotatingVelocity(body, pos, _u)).lengthSq() < params.walkSpeed ** 2) delete state.landing
  }

  store(pos, state.pos)
  store(vel, state.vel)
}

/** Higher than this over the ground no boulder reaches you, m. */
const BOULDER_REACH = 4
/** m: a boulder's top this far above your feet is a step, not a wall. */
const STEP_UP = 0.3
const _boulders: Boulder[] = []
const _to = new Vector3()

/**
 * Keep the player out of boulders (boulders.ts). From the side one only ever
 * pushes level: it stops you, or you slide round it; it never tips you
 * upwards, which in this gravity would send you flying. From above, or with
 * its top within a step, it holds you up. Returns whether one does.
 */
export function collideBoulders(pos: Vector3, vel: Vector3, body: Body, t: number, params: PlayerParams): boolean {
  if (!body.params.terrain.boulders) return false
  toBodyFixed(body, t, pos, _fixed)
  let held = false, moved = false
  for (const b of bouldersNear(body, _fixed, 1, _boulders)) {
    _to.copy(_fixed).sub(b.p)
    const h = _to.dot(b.up), feet = h - params.radius
    const side = _to.addScaledVector(b.up, -h).length()
    if (feet >= b.height + params.contactTolerance || side >= b.radius + BODY_RADIUS) continue
    if (feet > b.height - STEP_UP) {
      // On top, if you are over it and not just brushing past.
      if (side > b.radius) continue
      if (feet < b.height) _fixed.addScaledVector(b.up, b.height - feet)
      _nl.copy(b.up)
      held = true
    } else {
      if (side < 1e-6) _to.set(b.up.y, b.up.z, b.up.x).addScaledVector(b.up, -_to.dot(b.up))
      _nl.copy(_to).normalize()
      _fixed.addScaledVector(_nl, b.radius + BODY_RADIUS - side)
    }
    moved = true
    toInertial(body, t, _nl, _nI)
    corotatingVelocity(body, pos, _u)
    const vn = vel.dot(_nI) - _u.dot(_nI)
    if (vn < 0) vel.addScaledVector(_nI, -vn)
  }
  if (moved) toInertial(body, t, _fixed, pos)
  return held
}
/** Half your width in the suit, m: how near a boulder's side you can stand. */
const BODY_RADIUS = 0.4

/** At a building's foot, where steps and floors carry you (keepFooting) and the ground is graded level. */
function atBuilding(pos: Vector3, body: Body, t: number, buildings: readonly Building[]): boolean {
  if (!buildings.length) return false
  toBodyFixed(body, t, pos, _fixed)
  return buildings.some(b => {
    toLocal(b, _fixed, _local)
    return _local.x * _local.x + _local.z * _local.z < (outerRadius(b) + 5) ** 2
  })
}

/** Slow enough, on ground level enough, to keep your feet on it? Leaves the ground's normal in _n. */
function gripped(pos: Vector3, vel: Vector3, body: Body, t: number, most: number): boolean {
  corotatingVelocity(body, pos, _u)
  if (_vRel.copy(vel).sub(_u).lengthSq() > most * most) return false
  ground.normalAt(body, t, pos, _n)
  return _n.dot(_up) > Math.SQRT1_2
}

// --- Buildings ---------------------------------------------------------------

/** Buildings further than this from the player (m, from their origin) are not checked. */
const BUILDING_RANGE = 80
/** A contact whose normal is this close to the building's up counts as standing on it (about 45°). */
const SUPPORT_COS = 0.7

/** The azimuth a building's dome slit faces now (asked for only when someone is at the dome). */
export type SlitOf = (b: Building) => number
const noSlit: SlitOf = () => 0

/** How far down a foot finds the next tread, m: walking off anything higher, you fall. */
const TREAD = 0.45

const _fixed = new Vector3()
const _local = new Vector3()
const _nl = new Vector3()
const _nI = new Vector3()

/**
 * Push a sphere (inertial position and velocity) out of every building box
 * it overlaps, dropping the part of its velocity (relative to the turning
 * ground) that runs into each. Returns whether one of them holds it up.
 */
export function collideBuildings(
  pos: Vector3, vel: Vector3, body: Body, t: number, buildings: readonly Building[], slitOf: SlitOf, r: number,
): boolean {
  let supported = false
  for (const b of buildings) {
    toBodyFixed(body, t, pos, _fixed)
    toLocal(b, _fixed, _local)
    if (_local.lengthSq() > BUILDING_RANGE * BUILDING_RANGE) continue
    let moved = false
    // Twice through: a push out of one solid can push into its neighbour (a corner).
    for (let pass = 0; pass < 2; pass++) {
      eachContact(b, () => slitOf(b), _local, r, _nl, depth => {
        _local.addScaledVector(_nl, depth)
        moved = true
        if (_nl.y > SUPPORT_COS) supported = true
        // The normal, body-fixed then inertial (a rotation: no origin).
        _nI.set(0, 0, 0).addScaledVector(load(b.x, _vT), _nl.x).addScaledVector(load(b.y, _vT), _nl.y)
          .addScaledVector(load(b.z, _vT), _nl.z)
        toInertial(body, t, _nI, _nI)
        corotatingVelocity(body, pos, _u)
        const vn = vel.dot(_nI) - _u.dot(_nI)
        if (vn < 0) vel.addScaledVector(_nI, -vn)
      })
    }
    if (moved) toInertial(body, t, toFixed(b, [_local.x, _local.y, _local.z], _fixed), pos)
  }
  return supported
}

/**
 * Whether a sphere of radius `r` at `pos` rests on a building's floor (or
 * desk, or step): its up direction (inertial) in `normal` if so.
 */
export function buildingSupport(
  pos: Vector3, body: Body, t: number, buildings: readonly Building[], slitOf: SlitOf, r: number, normal?: Vector3,
): boolean {
  for (const b of buildings) {
    toBodyFixed(body, t, pos, _fixed)
    toLocal(b, _fixed, _local)
    if (_local.lengthSq() > BUILDING_RANGE * BUILDING_RANGE) continue
    let held = false
    eachContact(b, () => slitOf(b), _local, r, _nl, () => (held = _nl.y > SUPPORT_COS))
    if (held) {
      if (normal) toInertial(body, t, load(b.y, normal), normal)
      return true
    }
  }
  return false
}

const _down = new Vector3()
const _try = new Vector3()

/**
 * On stairs you keep your feet: with a hand on the rail, someone who steps
 * off a tread comes down on the next one instead of sailing over it, as the
 * low gravity would otherwise have it. If a building's floor lies within
 * TREAD below a walking player, put them on it and drop their vertical
 * velocity; true if so. Only in buildings: open ground has no rail.
 */
function keepFooting(
  pos: Vector3, vel: Vector3, body: Body, t: number, buildings: readonly Building[], slitOf: SlitOf, r: number,
): boolean {
  if (!buildings.length) return false
  _down.copy(pos).normalize()
  if (!buildingSupport(_try.copy(pos).addScaledVector(_down, -TREAD), body, t, buildings, slitOf, r)) return false
  let free = 0, touch = TREAD
  for (let i = 0; i < 10; i++) {
    const mid = (free + touch) / 2
    if (buildingSupport(_try.copy(pos).addScaledVector(_down, -mid), body, t, buildings, slitOf, r)) touch = mid
    else free = mid
  }
  pos.addScaledVector(_down, -touch)
  vel.addScaledVector(_down, -(vel.dot(_down) - corotatingVelocity(body, pos, _u).dot(_down)))
  return true
}
