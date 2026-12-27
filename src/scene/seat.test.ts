import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { toBodyFixed, toInertial } from '../sim/body'
import { newHomeWorld } from '../sim/home'
import { bodyOf } from '../sim/world'
import { Glide, quadTransform } from './seat'

/** Apply a CSS matrix3d (column-major) to a 2D point, with the perspective divide. */
function apply(css: string, x: number, y: number) {
  const m = css.slice('matrix3d('.length, -1).split(',').map(Number)
  const w = m[3] * x + m[7] * y + m[15]
  return { x: (m[0] * x + m[4] * y + m[12]) / w, y: (m[1] * x + m[5] * y + m[13]) / w }
}

describe('drawing a panel onto a monitor', () => {
  it('maps the panel corners exactly onto the projected corners of the screen, in perspective', () => {
    const W = 676, H = 416
    // A monitor seen at an angle: a trapezoid, nearer edge taller.
    const quad = [{ x: 210, y: 140 }, { x: 905, y: 180 }, { x: 890, y: 560 }, { x: 225, y: 610 }]
    const t = quadTransform(quad, W, H)
    const corners = [[0, 0], [W, 0], [W, H], [0, H]]
    corners.forEach(([x, y], i) => {
      const p = apply(t, x, y)
      expect(p.x).toBeCloseTo(quad[i].x, 6)
      expect(p.y).toBeCloseTo(quad[i].y, 6)
    })
    // Straight lines stay straight: the middle of the top edge lands on the top edge.
    const mid = apply(t, W / 2, 0)
    const cross = (mid.x - quad[0].x) * (quad[1].y - quad[0].y) - (mid.y - quad[0].y) * (quad[1].x - quad[0].x)
    expect(Math.abs(cross)).toBeLessThan(1e-6)
  })

  it('reduces to a plain scale and shift for a screen seen face on', () => {
    const t = quadTransform([{ x: 100, y: 50 }, { x: 438, y: 50 }, { x: 438, y: 258 }, { x: 100, y: 258 }], 676, 416)
    const p = apply(t, 338, 208)
    expect(p.x).toBeCloseTo(269, 9)
    expect(p.y).toBeCloseTo(154, 9)
  })
})

describe('sitting down', () => {
  it('ends at the monitor, and never leaves the room on the way, at any frame rate, though the ground moves', () => {
    const body = bodyOf(newHomeWorld('me'), 'home')
    const seat = body.terrain.surfacePoint(0.9, 0.1, 0.3), look = seat.clone().add(new Vector3(0, 0.8, 0))
    const stood = seat.clone().add(new Vector3(0, 1.5, 1))
    const speed = toInertial(body, 1, seat).distanceTo(toInertial(body, 0, seat))
    expect(speed).toBeGreaterThan(100) // m/s: what the glide has to go along with
    for (const fps of [10, 60, 144]) {
      const glide = new Glide()
      glide.start(body, 0, stood.clone(), look.clone())
      const eye = new Vector3(), at = new Vector3()
      let before = Infinity
      for (let i = 1; i <= 2 * fps; i++) {
        toInertial(body, i / fps, seat, eye)
        toInertial(body, i / fps, look, at)
        glide.step(body, i / fps, 1 / fps, eye, at)
        const off = toBodyFixed(body, i / fps, eye).distanceTo(seat)
        expect(off).toBeLessThanOrEqual(before + 1e-6)
        before = off
      }
      expect(before).toBeLessThan(1e-3)
    }
  })
})
