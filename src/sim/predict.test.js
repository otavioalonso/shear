import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ASTEROID } from './asteroid.js'
import { PLAYER_PARAMS, createPlayerState, stepPlayer } from './player.js'
import { predictTrajectory } from './predict.js'

describe('predictTrajectory', () => {
  it('predicts where a ballistic hop lands', () => {
    const s = createPlayerState(ASTEROID, new Vector3(-0.2, 0.9, 0.4).normalize())
    const up = s.pos.clone().normalize()
    const east = new Vector3(0, 1, 0).cross(up).normalize()
    s.vel.copy(up).multiplyScalar(8).addScaledVector(east, 10)
    s.grounded = false
    s.pos.addScaledVector(up, 0.1)

    const pred = predictTrajectory(s.pos, s.vel, ASTEROID, { contactRadius: PLAYER_PARAMS.radius })
    expect(pred.landing).not.toBeNull()

    const input = { heading: east }
    let steps = 0
    while (!s.grounded && steps++ < 100000) stepPlayer(s, input, ASTEROID)
    const actual = ASTEROID.terrain.surfacePoint(s.pos.x, s.pos.y, s.pos.z)
    expect(pred.landing.distanceTo(actual)).toBeLessThan(0.5)
  })

  it('traces a closed circular orbit without landing', () => {
    const g = ASTEROID.surfaceGravity
    const r = 1300
    const pos = new Vector3(r, 0, 0)
    const vel = new Vector3(0, 0, -Math.sqrt(g * r))
    const out = new Float32Array(3 * 5000)
    const pred = predictTrajectory(pos, vel, ASTEROID, { out, stride: 3, detectClosure: true })
    expect(pred.landing).toBeNull()
    expect(pred.closed).toBe(true)
    for (let i = 0; i < pred.count; i++) {
      const pr = Math.hypot(out[3 * i], out[3 * i + 1], out[3 * i + 2])
      expect(Math.abs(pr - r)).toBeLessThan(1)
    }
  })
})
