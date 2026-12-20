import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ASTEROID } from './asteroid.js'
import {
  PLAYER_PARAMS, SIM_DT, createPlayerState, createStepper, advancePlayer, stepPlayer,
} from './player.js'

const P = PLAYER_PARAMS
const dir = new Vector3(0.3, 0.8, -0.5).normalize()

function headingAt(pos) {
  const up = pos.clone().normalize()
  return new Vector3(1, 0, 0).addScaledVector(up, -up.x).normalize()
}

function run(state, input, seconds) {
  const n = Math.round(seconds / SIM_DT)
  for (let i = 0; i < n; i++) stepPlayer(state, input, ASTEROID)
  return state
}

const altitude = (s) => s.pos.length() - ASTEROID.terrain.radiusAt(s.pos.x, s.pos.y, s.pos.z) - P.radius

describe('player on the ground', () => {
  it('stands still without drifting', () => {
    const s = createPlayerState(ASTEROID, dir)
    const start = s.pos.clone()
    run(s, { heading: headingAt(s.pos) }, 10)
    expect(s.pos.distanceTo(start)).toBeLessThan(1e-3)
    expect(s.grounded).toBe(true)
  })

  it('walks at walking speed and stays on the ground', () => {
    const s = createPlayerState(ASTEROID, dir)
    const input = { forward: 1, heading: headingAt(s.pos) }
    let groundedSteps = 0
    const n = Math.round(20 / SIM_DT)
    for (let i = 0; i < n; i++) {
      input.heading = headingAt(s.pos)
      stepPlayer(s, input, ASTEROID)
      if (s.grounded) groundedSteps++
    }
    expect(s.vel.length()).toBeGreaterThan(P.walkSpeed * 0.9)
    expect(s.vel.length()).toBeLessThan(P.walkSpeed * 1.1)
    expect(groundedSteps / n).toBeGreaterThan(0.99)
  })

  it('brakes to a stop at the traction limit when input is released', () => {
    const s = createPlayerState(ASTEROID, dir)
    run(s, { forward: 1, heading: headingAt(s.pos) }, 3)
    const v0 = s.vel.length()
    run(s, { heading: headingAt(s.pos) }, 0.5 * v0 / P.groundAccel)
    expect(s.vel.length()).toBeGreaterThan(0.3 * v0) // not an instant stop
    run(s, { heading: headingAt(s.pos) }, v0 / P.groundAccel)
    expect(s.vel.length()).toBeLessThan(0.05)
  })
})

describe('leaving and returning to the ground', () => {
  it('jetpack lifts off and caps the climb rate', () => {
    const s = createPlayerState(ASTEROID, dir)
    run(s, { jet: true, heading: headingAt(s.pos) }, 2)
    const up = s.pos.clone().normalize()
    expect(s.grounded).toBe(false)
    expect(altitude(s)).toBeGreaterThan(3)
    expect(s.vel.dot(up)).toBeLessThan(P.maxClimbSpeed + 0.2)
  })

  it('keeps along-ground momentum on landing', () => {
    const s = createPlayerState(ASTEROID, dir)
    const up = s.pos.clone().normalize()
    s.pos.addScaledVector(up, 5)
    s.grounded = false
    const tangent = headingAt(s.pos)
    s.vel.copy(tangent).multiplyScalar(20)
    const input = { heading: tangent }
    let steps = 0
    while (!s.grounded && steps++ < 10000) stepPlayer(s, input, ASTEROID)
    expect(s.grounded).toBe(true)
    // Landing removes the into-ground part only: still sliding at close to 20 m/s.
    expect(s.vel.length()).toBeGreaterThan(17)
  })

  it('leaves the ground when running faster than the ground curves away', () => {
    const s = createPlayerState(ASTEROID, dir)
    s.vel.copy(headingAt(s.pos)).multiplyScalar(100) // above circular speed sqrt(gR) ≈ 69 m/s
    run(s, { heading: headingAt(s.pos) }, 2)
    expect(s.grounded).toBe(false)
    expect(altitude(s)).toBeGreaterThan(1)
  })
})

describe('fixed-step advance', () => {
  it('gives the same motion at different frame rates', () => {
    const results = [1 / 30, 1 / 60, 1 / 144].map((frame) => {
      const s = createPlayerState(ASTEROID, dir)
      const heading = headingAt(s.pos)
      const up = s.pos.clone().normalize()
      s.pos.addScaledVector(up, 0.5)
      s.vel.copy(up).multiplyScalar(6).addScaledVector(heading, 10)
      s.grounded = false
      const st = createStepper(s)
      const input = { forward: 1, heading }
      let alpha = 0
      const frames = Math.round(3 / frame)
      for (let i = 0; i < frames; i++) {
        alpha = advancePlayer(st, frame, (x) => stepPlayer(x, input, ASTEROID))
      }
      return st.prev.pos.clone().lerp(st.state.pos, alpha)
    })
    expect(results[0].distanceTo(results[1])).toBeLessThan(0.05)
    expect(results[1].distanceTo(results[2])).toBeLessThan(0.05)
  })
})

describe('coasting', () => {
  it('follows the Kepler orbit exactly, conserving energy', () => {
    const s = createPlayerState(ASTEROID, dir)
    const up = s.pos.clone().normalize()
    s.pos.addScaledVector(up, 200)
    s.vel.copy(headingAt(s.pos)).multiplyScalar(Math.sqrt(ASTEROID.mu / s.pos.length()))
    s.grounded = false
    const energy = (x) => x.vel.lengthSq() / 2 - ASTEROID.mu / x.pos.length()
    const e0 = energy(s)
    run(s, { heading: headingAt(s.pos) }, 300)
    expect(s.grounded).toBe(false)
    expect(Math.abs(energy(s) - e0)).toBeLessThan(1e-6 * Math.abs(e0))
  })
})
