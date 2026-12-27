import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { HOME } from '../sim/home'
import { toInertial } from '../sim/body'
import { LandingMarker } from './LandingMarker'

describe('the mark where you will land', () => {
  it('stands on its place on the turning ground at any frame rate, and follows when it moves', () => {
    for (const fps of [10, 60, 144]) {
      const m = new LandingMarker(), place = HOME.terrain.surfacePoint(0.9, 0.2, 0.3), eye = new THREE.Vector3()
      let t = 1000
      const run = (s: number, to: THREE.Vector3) => {
        for (let i = 0; i < s * fps; i++) { t += 1 / fps; m.update(HOME, t, 1 / fps, to, 8, toInertial(HOME, t, to, eye).multiplyScalar(1.00002), 1) }
      }
      run(1, place)
      expect(m.place(HOME, t).distanceTo(place)).toBeLessThan(0.1)
      const next = HOME.terrain.surfacePoint(0.9, 0.2, 0.30002)
      run(1, next)
      expect(m.place(HOME, t).distanceTo(next)).toBeLessThan(0.1)
    }
  })

  it('does not show for a hop', () => {
    const m = new LandingMarker()
    m.update(HOME, 0, 0.016, HOME.terrain.surfacePoint(1, 0, 0), 0.5, new THREE.Vector3(), 1)
    expect(m.mesh.visible).toBe(false)
  })
})
