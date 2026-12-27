import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ASTEROID, ASTEROID_PARAMS } from './asteroid'
import { HOME, morningSite } from './home'
import { corotatingVelocity, getBody, toBodyFixed } from './body'
import {
  PLAYER_PARAMS, SIM_DT, createPlayer, sanitizeInput, stepPlayer,
  type PlayerInput, type PlayerState,
} from './player'
import { load, type Vec3 } from './vec'

const P = PLAYER_PARAMS
const dir: Vec3 = [0.3, 0.8, -0.5]

const posOf = (s: PlayerState) => load(s.pos)
const velOf = (s: PlayerState) => load(s.vel)
/** Velocity relative to the turning ground below. */
const relVelOf = (s: PlayerState) => velOf(s).sub(corotatingVelocity(ASTEROID, posOf(s)))

/** World clock shared by the helpers; each test starts a fresh player at t = 0. */
let t = 0

/** Unit vector tangent to the surface at the player, roughly along +X. */
function headingAt(s: PlayerState): Vec3 {
  const up = posOf(s).normalize()
  const h = new Vector3(1, 0, 0).addScaledVector(up, -up.x).normalize()
  return [h.x, h.y, h.z]
}

function input(s: PlayerState, partial: Partial<PlayerInput> = {}): PlayerInput {
  return sanitizeInput({ heading: headingAt(s), ...partial }, s)
}

function step(s: PlayerState, partial: Partial<PlayerInput> = {}) {
  stepPlayer(s, input(s, partial), ASTEROID, t)
  t += SIM_DT
}

function run(s: PlayerState, partial: Partial<PlayerInput>, seconds: number): PlayerState {
  const n = Math.round(seconds / SIM_DT)
  for (let i = 0; i < n; i++) step(s, partial)
  return s
}

function fresh(): PlayerState {
  t = 0
  return createPlayer('p', ASTEROID, dir, 0)
}

const altitude = (s: PlayerState) => {
  const p = toBodyFixed(ASTEROID, t, posOf(s))
  return p.length() - ASTEROID.terrain.radiusAt(p.x, p.y, p.z) - P.radius
}

/** Lift a fresh player `height` metres and give it velocity `up` (radial) plus `side` (along heading). */
/** A fresh player lifted `height` m, moving `up` (radial) and `side` (along heading) relative to the ground. */
function launched(height: number, up: number, side: number): PlayerState {
  const s = fresh()
  const u = posOf(s).normalize()
  const h = load(headingAt(s))
  const p = posOf(s).addScaledVector(u, height)
  const v = u.clone().multiplyScalar(up).addScaledVector(h, side).add(corotatingVelocity(ASTEROID, p))
  s.pos = [p.x, p.y, p.z]
  s.vel = [v.x, v.y, v.z]
  s.grounded = false
  return s
}

describe('player on the ground', () => {
  it('stands still on the turning ground without drifting', () => {
    const s = fresh()
    const start = toBodyFixed(ASTEROID, 0, posOf(s))
    run(s, {}, 60)
    // Carried by the rotation in the inertial frame, fixed on the body.
    expect(posOf(s).distanceTo(load(createPlayer('p', ASTEROID, dir, 0).pos))).toBeGreaterThan(1)
    expect(toBodyFixed(ASTEROID, t, posOf(s)).distanceTo(start)).toBeLessThan(1e-3)
    expect(relVelOf(s).length()).toBeLessThan(1e-3)
    expect(s.grounded).toBe(true)
  })

  it('walks at walking speed and stays on smooth ground', () => {
    const smooth = getBody({ ...ASTEROID_PARAMS, id: 'smooth', terrain: { ...ASTEROID_PARAMS.terrain, craters: undefined } })
    t = 0
    const s = createPlayer('p', smooth, dir, 0)
    let groundedSteps = 0
    const n = Math.round(20 / SIM_DT)
    for (let i = 0; i < n; i++) {
      stepPlayer(s, input(s, { forward: 1 }), smooth, t)
      t += SIM_DT
      if (s.grounded) groundedSteps++
    }
    const rel = velOf(s).sub(corotatingVelocity(smooth, posOf(s))).length()
    expect(rel).toBeGreaterThan(P.walkSpeed * 0.9)
    expect(rel).toBeLessThan(P.walkSpeed * 1.1)
    expect(groundedSteps / n).toBeGreaterThan(0.99)
  })

  it('on cratered ground, a slow walk stays down and a fast run bounds over rims (v²κ > g)', () => {
    const fraction = (walkSpeed: number) => {
      t = 0
      const params = { ...P, walkSpeed }
      const s = createPlayer('p', ASTEROID, dir, 0, params)
      let grounded = 0
      const n = Math.round(30 / SIM_DT)
      for (let i = 0; i < n; i++) {
        stepPlayer(s, input(s, { forward: 1 }), ASTEROID, t, SIM_DT, params)
        t += SIM_DT
        if (s.grounded) grounded++
      }
      return grounded / n
    }
    expect(fraction(1.5)).toBeGreaterThan(0.99)
    expect(fraction(10)).toBeLessThan(0.97)
  })

  it('keeps its feet on the home world\'s rough ground at a walk', () => {
    const start = morningSite(HOME, 2461041.5, 0, 30)
    t = 0
    const s = createPlayer('p', HOME, [start.x, start.y, start.z], 0)
    let grounded = 0
    const n = Math.round(20 / SIM_DT)
    for (let i = 0; i < n; i++) {
      stepPlayer(s, input(s, { forward: 1 }), HOME, t)
      t += SIM_DT
      if (s.grounded) grounded++
    }
    expect(grounded / n).toBeGreaterThan(0.99)
    // Up to its walking speed, no faster: the grip only holds you down.
    expect(velOf(s).sub(corotatingVelocity(HOME, posOf(s))).length()).toBeLessThan(P.walkSpeed * 1.1)
  })

  it('brakes to a stop at the traction limit when input is released', () => {
    const s = fresh()
    run(s, { forward: 1 }, 3)
    const v0 = relVelOf(s).length()
    run(s, {}, 0.5 * v0 / P.groundAccel)
    expect(relVelOf(s).length()).toBeGreaterThan(0.3 * v0) // not an instant stop
    run(s, {}, v0 / P.groundAccel)
    expect(relVelOf(s).length()).toBeLessThan(0.05)
  })
})

describe('leaving and returning to the ground', () => {
  it('jetpack lifts off and caps the climb rate', () => {
    const s = fresh()
    run(s, { jet: true }, 2)
    const up = posOf(s).normalize()
    expect(s.grounded).toBe(false)
    expect(altitude(s)).toBeGreaterThan(3)
    expect(velOf(s).dot(up)).toBeLessThan(P.maxClimbSpeed + 0.2)
  })

  it('keeps along-ground momentum on landing', () => {
    const s = launched(5, 0, 20)
    let steps = 0
    while (!s.grounded && steps++ < 10000) step(s)
    expect(s.grounded).toBe(true)
    // Landing removes the into-ground part only: still sliding at close to 20 m/s.
    expect(relVelOf(s).length()).toBeGreaterThan(17)
  })

  it('leaves the ground when running faster than the ground curves away', () => {
    const s = fresh()
    const v = load(headingAt(s)).multiplyScalar(100) // above circular speed sqrt(mu/R) ≈ 69 m/s
    s.vel = [v.x, v.y, v.z]
    run(s, {}, 2)
    expect(s.grounded).toBe(false)
    expect(altitude(s)).toBeGreaterThan(1)
  })
})

describe('flying the jetpack', () => {
  const along = (s: PlayerState) => relVelOf(s).dot(load(headingAt(s)))

  it('a hop off a bump is not flight: the movement keys do nothing in the air', () => {
    const s = launched(5, 1, 3)
    const before = along(s)
    run(s, { forward: 1 }, 0.5)
    expect(s.grounded).toBe(false)
    expect(Math.abs(along(s) - before)).toBeLessThan(0.05) // coasting: no push forward
  })

  it('once the jetpack has fired, the movement keys steer it sideways at airAccel', () => {
    const s = launched(5, 1, 0)
    run(s, { jet: true }, 0.05)
    const before = along(s)
    run(s, { forward: 1 }, 1)
    expect(s.flying).toBe(true)
    expect(along(s) - before).toBeGreaterThan(0.9 * P.airAccel)
    expect(along(s) - before).toBeLessThan(1.1 * P.airAccel)
  })

  it('down-thrust brings a hop back to the ground far sooner than falling', () => {
    const fall = launched(5, 0.5, 0)
    let tFall = 0
    while (!fall.grounded && tFall < 60) { step(fall); tFall += SIM_DT }
    const thrust = launched(5, 0.5, 0)
    let tDown = 0
    while (!thrust.grounded && tDown < 60) { step(thrust, { down: true }); tDown += SIM_DT }
    expect(thrust.grounded).toBe(true)
    // From rest at height h: t = √(2h/a). Thrust adds jetAccel to gravity g, so the fall
    // shortens by about √(g / (g + jetAccel)): 0.54 here (g ≈ 4.8), 0.22 on the home world.
    const g = ASTEROID.mu / ASTEROID.radius ** 2
    expect(tDown / tFall).toBeLessThan(1.1 * Math.sqrt(g / (g + P.jetAccel)))
    // Landed: flight is over, and the movement keys walk again.
    step(thrust)
    expect(thrust.flying).toBe(false)
  })
})

describe('coasting', () => {
  it('follows the Kepler orbit exactly, conserving energy', () => {
    const s = launched(200, 0, Math.sqrt(ASTEROID.mu / (ASTEROID.radius + 200)))
    const energy = (x: PlayerState) => velOf(x).lengthSq() / 2 - ASTEROID.mu / posOf(x).length()
    const e0 = energy(s)
    run(s, {}, 300)
    expect(s.grounded).toBe(false)
    expect(Math.abs(energy(s) - e0)).toBeLessThan(1e-6 * Math.abs(e0))
  })
})

describe('sanitizeInput', () => {
  it('clamps axes, rejects bad headings and non-boolean jet', () => {
    const s = fresh()
    const bad = sanitizeInput({ forward: 5, right: NaN, jet: 'yes' as unknown as boolean, heading: [0, 0, 0] }, s)
    expect(bad.forward).toBe(1)
    expect(bad.right).toBe(0)
    expect(bad.jet).toBe(false)
    expect(bad.heading).toEqual(s.heading)
    expect(sanitizeInput(undefined, s)).toEqual({ forward: 0, right: 0, jet: false, heading: s.heading })
  })
})
