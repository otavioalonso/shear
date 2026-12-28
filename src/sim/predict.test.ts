import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ASTEROID } from './asteroid'
import { corotatingVelocity, toBodyFixed } from './body'
import { PLAYER_PARAMS, SIM_DT, createPlayer, sanitizeInput, stepPlayer } from './player'
import { findImpact } from './predict'
import { load } from './vec'

const mu = ASTEROID.mu

describe('findImpact', () => {
  for (const [up, side] of [[8, 10], [3, 40], [30, 0]]) {
    it(`matches where the player actually lands (up ${up}, side ${side} m/s)`, () => {
      const s = createPlayer('p', ASTEROID, [-0.2, 0.9, 0.4])
      const u = load(s.pos).normalize()
      const east = new Vector3(0, 1, 0).cross(u).normalize()
      const p = load(s.pos).addScaledVector(u, 0.1)
      const v = u.clone().multiplyScalar(up).addScaledVector(east, side).add(corotatingVelocity(ASTEROID, p))
      s.pos = [p.x, p.y, p.z]
      s.vel = [v.x, v.y, v.z]
      s.grounded = false

      const pred = findImpact(load(s.pos), load(s.vel), ASTEROID, { contactRadius: PLAYER_PARAMS.radius, t0: 0 })
      expect(pred.reason).toBe('impact')

      const input = sanitizeInput({ heading: [east.x, east.y, east.z] }, s)
      let steps = 0
      while (!s.grounded && steps < 1e6) stepPlayer(s, input, ASTEROID, steps++ * SIM_DT)
      // Compare where on the body each says the player comes down.
      const end = toBodyFixed(ASTEROID, steps * SIM_DT, load(s.pos))
      const actual = ASTEROID.terrain.surfacePoint(end.x, end.y, end.z)
      expect(pred.landingFixed!.distanceTo(actual)).toBeLessThan(0.3)
      expect(Math.abs(pred.time! - steps * SIM_DT)).toBeLessThan(0.05)
    })
  }

  it('reports a clear orbit when periapsis is above all terrain', () => {
    const r = 1300
    const pred = findImpact(new Vector3(r, 0, 0), new Vector3(0, 0, -Math.sqrt(mu / r)), ASTEROID)
    expect(pred.reason).toBe('clear')
  })

  it('reports escape for a hyperbolic departure', () => {
    const pred = findImpact(new Vector3(0, 1020, 0), new Vector3(0, 2 * Math.sqrt(2 * mu / 1020), 0), ASTEROID)
    expect(pred.reason).toBe('escapes')
  })

  it('finds an impact after a long elliptic arc', () => {
    // Sub-circular speed from high up: falls back half an orbit later.
    const r = 2500
    const pred = findImpact(new Vector3(r, 0, 0), new Vector3(0, 0, -0.5 * Math.sqrt(mu / r)), ASTEROID)
    expect(pred.reason).toBe('impact')
    expect(pred.landing!.length()).toBeLessThan(1020)
  })
})
