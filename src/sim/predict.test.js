import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ASTEROID } from './asteroid.js'
import { PLAYER_PARAMS, createPlayerState, stepPlayer } from './player.js'
import { findImpact } from './predict.js'

const mu = ASTEROID.mu

function hop(dir, up, side) {
  const s = createPlayerState(ASTEROID, dir.clone().normalize())
  const u = s.pos.clone().normalize()
  const east = new Vector3(0, 1, 0).cross(u).normalize()
  s.vel.copy(u).multiplyScalar(up).addScaledVector(east, side)
  s.pos.addScaledVector(u, 0.1)
  s.grounded = false
  return { s, east }
}

describe('findImpact', () => {
  for (const [up, side] of [[8, 10], [3, 40], [30, 0]]) {
    it(`matches where the player actually lands (up ${up}, side ${side} m/s)`, () => {
      const { s, east } = hop(new Vector3(-0.2, 0.9, 0.4), up, side)
      const pred = findImpact(s.pos, s.vel, ASTEROID, { contactRadius: PLAYER_PARAMS.radius })
      expect(pred.reason).toBe('impact')

      let steps = 0
      while (!s.grounded && steps++ < 1e6) stepPlayer(s, { heading: east }, ASTEROID)
      const actual = ASTEROID.terrain.surfacePoint(s.pos.x, s.pos.y, s.pos.z)
      expect(pred.landing.distanceTo(actual)).toBeLessThan(0.3)
      expect(Math.abs(pred.time - steps / 120)).toBeLessThan(0.05)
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
    expect(pred.landing.length()).toBeLessThan(1020)
  })
})
