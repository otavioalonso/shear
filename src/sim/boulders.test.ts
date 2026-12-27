import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { BOULDER_CELL, bouldersNear } from './boulders'
import { corotatingVelocity, toBodyFixed, toInertial } from './body'
import { newHomeWorld } from './home'
import { SIM_DT, createPlayer, stepPlayer, type PlayerState } from './player'
import { load, store } from './vec'
import { bodyOf } from './world'

const world = newHomeWorld('me'), body = bodyOf(world, 'home')
const at = (x: number, y: number, z: number) => body.terrain.surfacePoint(x, y, z)

describe('boulders', () => {
  it('are the same however you come to them, and lie on the ground', () => {
    const here = at(0.3, 0.2, 0.9)
    const a = bouldersNear(body, here, 6), further = here.clone().addScaledVector(new Vector3(0, 1, 0), 2 * BOULDER_CELL)
    const b = bouldersNear(body, further, 6)
    const shared = a.filter(x => b.includes(x))
    expect(shared.length).toBeGreaterThan(a.length / 3)
    for (const x of a) expect(Math.abs(x.p.length() - body.terrain.radiusAt(x.up.x, x.up.y, x.up.z))).toBeLessThan(1e-3)
  })

  it('follow N(>D) = 4.4e-5 D^-2.5 per m² on the plains', () => {
    let n = 0, big = 0, area = 0
    for (let k = 0; k < 40; k++) {
      const p = at(0.2 + 0.01 * k, 0.1 + 0.007 * k, 0.9)
      if (body.terrain.massifAt(...(p.clone().normalize().toArray() as [number, number, number])) > 0) continue
      const list = bouldersNear(body, p, 6)
      n += list.length; big += list.filter(b => b.size > 1.2).length; area += (13 * BOULDER_CELL) ** 2
    }
    const law = (d: number) => 0.05 * 0.06 ** 2.5 * (d ** -2.5 - 6 ** -2.5)
    expect(area).toBeGreaterThan(5e6)
    // Cells are 0.7 to 1 times as large on the ground as in the chart, away from the middle of a face.
    expect(n / area / law(0.6)).toBeGreaterThan(0.65)
    expect(n / area / law(0.6)).toBeLessThan(1.25)
    expect(big / n / (law(1.2) / law(0.6))).toBeGreaterThan(0.8)
    expect(big / n / (law(1.2) / law(0.6))).toBeLessThan(1.2)
  })

  it('leave ground cleared for building alone', () => {
    for (const s of Object.values(world.structures)) {
      const here = load(s.site)
      for (const b of bouldersNear(body, here, 2)) expect(b.p.distanceTo(here)).toBeGreaterThan(20)
    }
  })

  // A boulder on open ground, and a player some way from its middle, at height `over` its foot.
  const boulder = bouldersNear(body, at(0.3, 0.2, 0.9), 8).find(b => b.size > 1.5 && b.size < 4)!
  function player(offset: Vector3, over: number | null): PlayerState {
    const s = createPlayer('me', body, [boulder.up.x, boulder.up.y, boulder.up.z], 0)
    const p = boulder.p.clone().add(offset)
    p.setLength(over === null ? body.terrain.radiusAt(p.x, p.y, p.z) + 1 : p.length() + over)
    const q = toInertial(body, 0, p)
    store(q, s.pos)
    store(corotatingVelocity(body, q), s.vel)
    s.grounded = over === null
    return s
  }

  it('stop you when you walk into one, and never throw you off the ground', () => {
    const east = new Vector3(0, 1, 0).cross(boulder.up).normalize()
    for (const aside of [0, 0.3]) {
      const north = boulder.up.clone().cross(east)
      const s = player(east.clone().multiplyScalar(-(boulder.radius + 4)).addScaledVector(north, aside), null)
      let highest = 0, nearest = Infinity
      for (let i = 0; i < 4 / SIM_DT; i++) {
        const t = i * SIM_DT, h = toInertial(body, t, east)
        stepPlayer(s, { forward: 1, right: 0, jet: false, heading: [h.x, h.y, h.z] }, body, t)
        const p = toBodyFixed(body, t + SIM_DT, load(s.pos))
        highest = Math.max(highest, p.length() - body.terrain.radiusAt(p.x, p.y, p.z) - 1)
        const d = p.sub(boulder.p)
        nearest = Math.min(nearest, d.addScaledVector(boulder.up, -d.dot(boulder.up)).length())
      }
      expect(highest).toBeLessThan(0.1)
      expect(nearest).toBeGreaterThan(boulder.radius + 0.39)
    }
  })

  it('hold you up when you land on one', () => {
    const s = player(new Vector3(), boulder.height + 3)
    let t = 0
    for (let i = 0; i < 6 / SIM_DT; i++, t += SIM_DT) stepPlayer(s, { forward: 0, right: 0, jet: false, heading: s.heading }, body, t)
    const feet = toBodyFixed(body, t, load(s.pos)).sub(boulder.p).dot(boulder.up) - 1
    expect(feet).toBeCloseTo(boulder.height, 1)
    expect(s.grounded).toBe(true)
  })
})
