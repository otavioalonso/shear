import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { HOME, HOME_PARAMS, newHomeWorld } from './home'
import { corotatingVelocity, getBody, toBodyFixed, toInertial } from './body'
import { DERELICT_ID, placeDerelict } from './derelict'
import { floorOf, toFixed } from './observatory'
import { load, store } from './vec'
import { addPlayer, bodyOf, createWorld, deserializeWorld, roomOf, serializeWorld, stepWorld, worldTime, WORLD_SCHEMA } from './world'
import { HOME_TERRAIN } from './home-terrain'
import { chartAt, chartDirection, craterProfile, createRelief, type Chart } from './relief'
import { createTerrain } from './terrain'
import { seedRandom } from './random'

const R = HOME.radius
const chart = (): Chart => ({ face: 0, u: 0, v: 0, E: 1, F: 0, G: 1 })
const rng = seedRandom('relief-test')
const direction = () => {
  const z = 2 * rng() - 1, phi = 2 * Math.PI * rng(), s = Math.sqrt(1 - z * z)
  return new Vector3(s * Math.cos(phi), z, s * Math.sin(phi))
}

describe('the chart things are scattered in', () => {
  it('goes there and back, and measures distances on the sphere', () => {
    const q = { x: 0, y: 0, z: 0 }
    for (let i = 0; i < 200; i++) {
      const d = direction(), c = chartAt(d.x, d.y, d.z, chart())
      chartDirection(c.face, c.u, c.v, q)
      expect(Math.hypot(q.x - d.x, q.y - d.y, q.z - d.z)).toBeLessThan(1e-12)
      const du = 1e-5 * (rng() - 0.5), dv = 1e-5 * (rng() - 0.5)
      chartDirection(c.face, c.u + du, c.v + dv, q)
      const true2 = (q.x - d.x) ** 2 + (q.y - d.y) ** 2 + (q.z - d.z) ** 2
      expect((c.E * du * du + 2 * c.F * du * dv + c.G * dv * dv) / true2).toBeCloseTo(1, 3)
    }
  })
})

describe('small craters', () => {
  it('cover the ground as N(>D) = c D⁻² says: the fraction inside a rim is (π/2) c ln(Dmax / Dmin), less overlaps', () => {
    // One octave of sizes, sharp enough to see: inside a rim the ground is lower than the floor of its shallowest bowl halfway in.
    const c = 0.02, relief = createRelief(R, 'count', { craters: { density: c, minDiameter: 64, maxDiameter: 128 } })
    let below = 0
    const n = 60000
    for (let i = 0; i < n; i++) {
      const d = direction()
      if (relief.height(d.x, d.y, d.z, 0) < 0) below++
    }
    // The profile is below zero out to r₀, where (depth + rim) r² = depth, blended with the ejecta near the crest: found numerically.
    let r0 = 0
    while (craterProfile(r0, 0.2, 0.04) < 0) r0 += 0.001
    const expected = (Math.PI / 2) * c * Math.log(2) * r0 * r0
    expect(below / n / expected).toBeGreaterThan(0.85)
    expect(below / n / expected).toBeLessThan(1.15)
  })

  it('have no seams: the ground is continuous everywhere, cube edges included', () => {
    const t = HOME.terrain
    for (let i = 0; i < 4000; i++) {
      const d = direction()
      // Half of the points right by an edge between two cube faces.
      if (i % 2) d.setX(Math.abs(d.y) * (1 + 1e-9) * Math.sign(d.x || 1)).normalize()
      const a = t.radiusAt(d.x, d.y, d.z), b = t.radiusAt(d.x - 2e-9 * Math.sign(d.x), d.y, d.z)
      expect(Math.abs(a - b)).toBeLessThan(0.02) // 2 mm away: no cliff
    }
  })
})

describe('the ground of the home world at the scale of a walk', () => {
  it('has slopes of several degrees over decimetres to metres, as measured on the maria, away from the ranges', () => {
    let sum = 0, n = 0
    const up = new Vector3(), side = new Vector3()
    while (n < 3000) {
      const d = direction()
      if (HOME.terrain.massifAt(d.x, d.y, d.z) > 0) continue
      up.copy(d); side.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).cross(up).normalize()
      const q = d.clone().addScaledVector(side, 1 / R)
      sum += (HOME.terrain.radiusAt(q.x, q.y, q.z) - HOME.terrain.radiusAt(d.x, d.y, d.z)) ** 2
      n++
    }
    const slope = Math.atan(Math.sqrt(sum / n)) * 180 / Math.PI
    expect(slope).toBeGreaterThan(3)
    expect(slope).toBeLessThan(15)
  })

  it('has ranges two to four and a half kilometres high, that cover about the share of it they should', () => {
    let inside = 0, top = 0
    const plain = createTerrain(R, { ...HOME_TERRAIN, relief: undefined })
    for (let i = 0; i < 20000; i++) {
      const d = direction()
      if (HOME.terrain.massifAt(d.x, d.y, d.z) < 0.5) continue
      inside++
      top = Math.max(top, HOME.terrain.radiusAt(d.x, d.y, d.z) - plain.radiusAt(d.x, d.y, d.z))
    }
    expect(top).toBeGreaterThan(2000)
    expect(top).toBeLessThan(4500)
    expect(inside / 20000).toBeGreaterThan(0.05)
    expect(inside / 20000).toBeLessThan(0.3)
  })

  it('is level where it has been graded for a building', () => {
    const up = direction(), t = createTerrain(R, { ...HOME_TERRAIN, pads: [{ at: [up.x, up.y, up.z], height: 123, flat: 20, blend: 45 }] })
    const e = new Vector3(0, 1, 0).cross(up).normalize()
    for (const m of [0, 8, 19]) {
      const d = up.clone().addScaledVector(e, m / R)
      expect(t.radiusAt(d.x, d.y, d.z) - R).toBeCloseTo(123, 3)
    }
    const far = up.clone().addScaledVector(e, 60 / R)
    expect(t.radiusAt(far.x, far.y, far.z)).toBe(HOME.terrain.radiusAt(far.x, far.y, far.z))
  })
})

describe('worlds saved before the relief (schema 6)', () => {
  it('get it, with buildings and people still standing on the ground or on their floors', () => {
    const before = { ...HOME_TERRAIN, octaves: 17, roughness: 260 }
    delete before.smooth
    delete before.relief
    const w = createWorld([{ ...HOME_PARAMS, terrain: before }])
    addPlayer(w, 'outside', 'home', [0.3, 0.2, 0.9])
    placeDerelict(w, getBody(w.bodies.home), new Vector3(0.3, 0.2, 0.9))
    addPlayer(w, 'inside', 'home', [0.3, 0.2, 0.9])
    const b = w.structures[DERELICT_ID].building!, me = w.players.inside
    const p = toInertial(HOME, worldTime(w), toFixed(b, [5, floorOf(b) + 1, 7]))
    store(p, me.pos)
    store(corotatingVelocity(HOME, p), me.vel)
    const old = JSON.parse(serializeWorld(w))
    old.schema = 6
    delete old.bodies.home.terrain.pads
    const m = deserializeWorld(JSON.stringify(old)), body = bodyOf(m, 'home')
    expect(m.schema).toBe(WORLD_SCHEMA)
    expect(m.bodies.home.terrain.relief).toEqual(HOME_TERRAIN.relief)
    for (const s of Object.values(m.structures)) {
      const at = load(s.site)
      expect(at.length() - body.terrain.radiusAt(at.x, at.y, at.z)).toBeCloseTo(0, 2)
      // The floor is where it was above the site.
      expect(load(s.building!.origin).distanceTo(at)).toBeLessThan(1e-6)
    }
    const out = toBodyFixed(body, worldTime(m), load(m.players.outside.pos))
    expect(out.length() - body.terrain.radiusAt(out.x, out.y, out.z)).toBeCloseTo(1, 3)
    for (let i = 0; i < 240; i++) stepWorld(m)
    expect(roomOf(m, m.structures[DERELICT_ID], 'inside')).toBe('control')
    expect(m.players.inside.grounded && m.players.outside.grounded).toBe(true)
  })
})

describe('worlds saved before the glaciers lay level (schema 7)', () => {
  it('get them, with nobody left under the ice and no building near it', () => {
    const w = newHomeWorld('me')
    // A deep place, now under nitrogen, and somebody at its bottom.
    const { nitrogenWander: _, ...ices } = HOME_TERRAIN.ices!
    w.bodies.home = { ...w.bodies.home, terrain: { ...w.bodies.home.terrain, ices: { ...ices, nitrogenBelow: -9000 } } }
    const before = bodyOf(w, 'home'), low = new Vector3()
    let least = Infinity
    for (let i = 0; i < 3000; i++) {
      const y = -1 + (2 * i + 1) / 3000, s = Math.sqrt(1 - y * y), x = s * Math.cos(2.4 * i), z = s * Math.sin(2.4 * i), h = before.terrain.radiusAt(x, y, z)
      if (h < least) { least = h; low.set(x, y, z) }
    }
    addPlayer(w, 'deep', 'home', [low.x, low.y, low.z])
    const old = JSON.parse(serializeWorld(w))
    old.schema = 7
    const m = deserializeWorld(JSON.stringify(old)), body = bodyOf(m, 'home'), up = (id: string) => toBodyFixed(body, worldTime(m), load(m.players[id].pos))
    expect(m.schema).toBe(WORLD_SCHEMA)
    expect(m.bodies.home.terrain.ices).toEqual(HOME_TERRAIN.ices)
    expect(m.bodies.home.terrain.pads).toEqual(w.bodies.home.terrain.pads)
    const p = up('deep')
    expect(p.length() - least).toBeGreaterThan(20)
    expect(p.length() - body.terrain.radiusAt(p.x, p.y, p.z)).toBeCloseTo(1, 3)
    expect(m.players.me.pos).toEqual(w.players.me.pos)
    for (const s of Object.values(m.structures)) {
      const at = load(s.site), u = at.clone().normalize()
      expect(at.length() - body.terrain.radiusAt(at.x, at.y, at.z)).toBeCloseTo(0, 2)
      expect(at.length() - body.radius).toBeGreaterThan(body.terrain.iceLevelAt(u.x, u.y, u.z) + 5)
    }
  })
})
