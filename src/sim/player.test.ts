import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ASTEROID } from './asteroid'
import {
  PLAYER_PARAMS, SIM_DT, createPlayer, sanitizeInput, stepPlayer,
  type PlayerInput, type PlayerState,
} from './player'
import { load, type Vec3 } from './vec'

const P = PLAYER_PARAMS
const dir: Vec3 = [0.3, 0.8, -0.5]

const posOf = (s: PlayerState) => load(s.pos)
const velOf = (s: PlayerState) => load(s.vel)

/** Unit vector tangent to the surface at the player, roughly along +X. */
function headingAt(s: PlayerState): Vec3 {
  const up = posOf(s).normalize()
  const h = new Vector3(1, 0, 0).addScaledVector(up, -up.x).normalize()
  return [h.x, h.y, h.z]
}

function input(s: PlayerState, partial: Partial<PlayerInput> = {}): PlayerInput {
  return sanitizeInput({ heading: headingAt(s), ...partial }, s)
}

function run(s: PlayerState, partial: Partial<PlayerInput>, seconds: number): PlayerState {
  const n = Math.round(seconds / SIM_DT)
  for (let i = 0; i < n; i++) stepPlayer(s, input(s, partial), ASTEROID)
  return s
}

const altitude = (s: PlayerState) => {
  const p = posOf(s)
  return p.length() - ASTEROID.terrain.radiusAt(p.x, p.y, p.z) - P.radius
}

/** Lift a fresh player `height` metres and give it velocity `up` (radial) plus `side` (along heading). */
function launched(height: number, up: number, side: number): PlayerState {
  const s = createPlayer('p', ASTEROID, dir)
  const u = posOf(s).normalize()
  const h = load(headingAt(s))
  const p = posOf(s).addScaledVector(u, height)
  const v = u.clone().multiplyScalar(up).addScaledVector(h, side)
  s.pos = [p.x, p.y, p.z]
  s.vel = [v.x, v.y, v.z]
  s.grounded = false
  return s
}

describe('player on the ground', () => {
  it('stands still without drifting', () => {
    const s = createPlayer('p', ASTEROID, dir)
    const start = posOf(s)
    run(s, {}, 10)
    expect(posOf(s).distanceTo(start)).toBeLessThan(1e-3)
    expect(s.grounded).toBe(true)
  })

  it('walks at walking speed and stays on the ground', () => {
    const s = createPlayer('p', ASTEROID, dir)
    let groundedSteps = 0
    const n = Math.round(20 / SIM_DT)
    for (let i = 0; i < n; i++) {
      stepPlayer(s, input(s, { forward: 1 }), ASTEROID)
      if (s.grounded) groundedSteps++
    }
    expect(velOf(s).length()).toBeGreaterThan(P.walkSpeed * 0.9)
    expect(velOf(s).length()).toBeLessThan(P.walkSpeed * 1.1)
    expect(groundedSteps / n).toBeGreaterThan(0.99)
  })

  it('brakes to a stop at the traction limit when input is released', () => {
    const s = createPlayer('p', ASTEROID, dir)
    run(s, { forward: 1 }, 3)
    const v0 = velOf(s).length()
    run(s, {}, 0.5 * v0 / P.groundAccel)
    expect(velOf(s).length()).toBeGreaterThan(0.3 * v0) // not an instant stop
    run(s, {}, v0 / P.groundAccel)
    expect(velOf(s).length()).toBeLessThan(0.05)
  })
})

describe('leaving and returning to the ground', () => {
  it('jetpack lifts off and caps the climb rate', () => {
    const s = createPlayer('p', ASTEROID, dir)
    run(s, { jet: true }, 2)
    const up = posOf(s).normalize()
    expect(s.grounded).toBe(false)
    expect(altitude(s)).toBeGreaterThan(3)
    expect(velOf(s).dot(up)).toBeLessThan(P.maxClimbSpeed + 0.2)
  })

  it('keeps along-ground momentum on landing', () => {
    const s = launched(5, 0, 20)
    let steps = 0
    while (!s.grounded && steps++ < 10000) stepPlayer(s, input(s), ASTEROID)
    expect(s.grounded).toBe(true)
    // Landing removes the into-ground part only: still sliding at close to 20 m/s.
    expect(velOf(s).length()).toBeGreaterThan(17)
  })

  it('leaves the ground when running faster than the ground curves away', () => {
    const s = createPlayer('p', ASTEROID, dir)
    const v = load(headingAt(s)).multiplyScalar(100) // above circular speed sqrt(mu/R) ≈ 69 m/s
    s.vel = [v.x, v.y, v.z]
    run(s, {}, 2)
    expect(s.grounded).toBe(false)
    expect(altitude(s)).toBeGreaterThan(1)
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
    const s = createPlayer('p', ASTEROID, dir)
    const bad = sanitizeInput({ forward: 5, right: NaN, jet: 'yes' as unknown as boolean, heading: [0, 0, 0] }, s)
    expect(bad.forward).toBe(1)
    expect(bad.right).toBe(0)
    expect(bad.jet).toBe(false)
    expect(bad.heading).toEqual(s.heading)
    expect(sanitizeInput(undefined, s)).toEqual({ forward: 0, right: 0, jet: false, heading: s.heading })
  })
})
