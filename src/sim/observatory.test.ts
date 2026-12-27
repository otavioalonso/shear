import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { DEG } from './astro/constants'
import { corotatingVelocity, toBodyFixed, toInertial } from './body'
import { DERELICT_ID, SMALL_DOME_ID } from './derelict'
import { HOME, newHomeWorld } from './home'
import { SLEW_RATE, localDirection } from './mount'
import { OBSERVATORY as O, azimuth, toFixed, toLocal, type Building, type Ring } from './observatory'
import { PLAYER_PARAMS } from './player'
import { seedRandom } from './random'
import { sphereDome, sphereRing } from './solids'
import {
  altitudeAt, applyCommand, atTelescope, bodyOf, deserializeWorld, pointingOf, roomOf, stepWorld, worldTime, WORLD_SCHEMA, type WorldState,
} from './world'
import { load, store, type Vec3 } from './vec'

const fresh = () => {
  const w = newHomeWorld('me')
  return { w, s: w.structures[DERELICT_ID], b: w.structures[DERELICT_ID].building! }
}
const floorOf = (b: Building) => b.rooms.find(r => r.id === 'control')!.y0 + 0.1

/** Put the player at a local position of the building, at rest relative to the ground. */
function place(w: WorldState, b: Building, local: Vec3) {
  const me = w.players.me
  const p = toInertial(HOME, worldTime(w), toFixed(b, local))
  store(p, me.pos)
  store(corotatingVelocity(HOME, p), me.vel)
  me.grounded = false
}
const localOf = (w: WorldState, b: Building) =>
  toLocal(b, toBodyFixed(HOME, worldTime(w), load(w.players.me.pos)))
/** An inertial heading along a local horizontal axis. */
const along = (w: WorldState, b: Building, axis: 'x' | 'z', sign: number): Vec3 =>
  toInertial(HOME, worldTime(w), load(b[axis]).multiplyScalar(sign)).toArray() as Vec3
const walk = (w: WorldState, heading: Vec3, seconds: number) => {
  for (let i = 0; i < seconds * 120; i++) stepWorld(w, { me: { forward: 1, heading } })
}

/** Heading (inertial) along a local horizontal direction. */
const towards = (w: WorldState, b: Building, d: Vec3): Vec3 =>
  toInertial(HOME, worldTime(w), new Vector3().addScaledVector(load(b.x), d[0]).addScaledVector(load(b.z), d[2])).toArray() as Vec3

describe('the observatory', () => {
  it('has a floor you stand on: dropped inside, you land and stay put', () => {
    const { w, s, b } = fresh()
    place(w, b, [5, floorOf(b) + 3, 7])
    for (let i = 0; i < 4 * 120; i++) stepWorld(w)
    const landed = localOf(w, b).clone()
    for (let i = 0; i < 6 * 120; i++) stepWorld(w)
    const l = localOf(w, b)
    expect(w.players.me.grounded).toBe(true)
    expect(l.y - floorOf(b)).toBeCloseTo(PLAYER_PARAMS.radius, 2)
    // The fall drifts a few centimetres: the world spins fast enough (ω²r ≈ 0.037 m/s², 6 % of g)
    // that a plumb line hangs about 1° off the radial at this latitude, and the floor is level with the radial.
    expect(Math.hypot(l.x - 5, l.z - 7)).toBeLessThan(0.06)
    expect(l.distanceTo(landed)).toBeLessThan(0.002) // once down, traction holds you
    expect(roomOf(w, s, 'me')).toBe('control')
  })

  it('has a round wall: walking into it, you stop a body radius from it', () => {
    const { w, b } = fresh()
    const d = azimuth(140 * DEG)
    place(w, b, [6 * d[0], floorOf(b) + 1, 6 * d[2]])
    walk(w, towards(w, b, d), 5)
    const l = localOf(w, b)
    expect(Math.hypot(l.x, l.z)).toBeCloseTo(O.inner - PLAYER_PARAMS.radius, 1)
    expect(w.players.me.grounded).toBe(true)
  })

  it('has a door and steps: you can walk out to the ground, and back in', () => {
    const { w, s, b } = fresh()
    place(w, b, [0, floorOf(b) + 1, 8])
    walk(w, along(w, b, 'z', 1), 6)
    const l = localOf(w, b)
    expect(l.z).toBeGreaterThan(O.outer + 8)
    expect(roomOf(w, s, 'me')).toBe(null)
    const me = toBodyFixed(HOME, worldTime(w), load(w.players.me.pos))
    expect(me.length() - bodyOf(w, 'home').terrain.radiusAt(me.x, me.y, me.z)).toBeCloseTo(PLAYER_PARAMS.radius, 1)
    walk(w, along(w, b, 'z', -1), 5)
    expect(roomOf(w, s, 'me')).toBe('control')
  })

  it('has stairs you climb and come down on your feet, though the gravity is a sixteenth of Earth\'s', () => {
    const { w, s, b } = fresh()
    const steps = b.rings.filter(r => r.part === 'step')
    const mid = (steps[0].r0 + steps[0].r1) / 2
    const at = azimuth(steps[0].a0! - 0.12)
    place(w, b, [mid * at[0], floorOf(b) + 1, mid * at[2]])
    stepWorld(w)
    let airborne = 0
    /** Walk round the wall, steering for the middle of the stair. */
    const climb = (sign: 1 | -1, until: (a: number) => boolean) => {
      for (let i = 0; i < 20 * 120; i++) {
        const l = localOf(w, b), h = Math.hypot(l.x, l.z), a = Math.atan2(l.x, l.z)
        if (until(a)) return
        const inward = (h - mid) * 0.5
        const d: Vec3 = [sign * Math.cos(a) - inward * Math.sin(a), 0, -sign * Math.sin(a) - inward * Math.cos(a)]
        stepWorld(w, { me: { forward: 1, heading: towards(w, b, d) } })
        if (!w.players.me.grounded) airborne++
      }
    }
    climb(1, a => a > steps.at(-1)!.a1! + 0.15)
    expect(localOf(w, b).y - floorOf(b)).toBeCloseTo(O.observing + 1, 1)
    expect(roomOf(w, s, 'me')).toBe('dome')
    climb(-1, a => a < steps[0].a0! - 0.1)
    expect(localOf(w, b).y - floorOf(b)).toBeCloseTo(1, 1)
    expect(airborne).toBeLessThan(5) // ticks, of well over a thousand
  })

  it('lets you work on the telescope from the observing floor, not from the room under it', () => {
    const { w, s, b } = fresh()
    place(w, b, [6, floorOf(b) + O.observing + 1, 0])
    expect(atTelescope(w, s, 'me')).toBe(true)
    place(w, b, [4.5, floorOf(b) + 1, 0])
    expect(atTelescope(w, s, 'me')).toBe(false)
  })

  it('stays dark until its owner throws the breaker', () => {
    const { w, s, b } = fresh()
    const power = () => applyCommand(w, { type: 'power', player: 'me', structureId: DERELICT_ID })
    const breaker = b.fixtures.find(f => f.kind === 'breaker')!
    place(w, b, [breaker.p[0] + 1.2 * breaker.facing[0], floorOf(b) + 1, breaker.p[2] + 1.2 * breaker.facing[2]])
    expect(power()).toEqual({ ok: false, error: 'not yours' })
    expect(applyCommand(w, { type: 'claim', player: 'me', structureId: DERELICT_ID }).ok).toBe(true) // the whole site
    expect(s.owner).toBe('me')
    expect(power()).toEqual({ ok: true })
    expect(b.powered).toBe(true)
    place(w, b, [0, floorOf(b) + 1, 5])
    b.powered = false
    expect(power()).toEqual({ ok: false, error: 'too far from the breaker' })
  })
})

describe('curved solids', () => {
  /** The nearest of many points of a solid to p: what the exact contact is checked against. */
  const nearest = (points: Vector3[], p: Vector3) => Math.min(...points.map(q => q.distanceTo(p)))

  it('finds the nearest point of an arc of wall, from any side', () => {
    const g: Ring = { r0: 3, r1: 4, y0: 0, y1: 2, a0: 0.5, a1: 2.2, part: 'wall' }
    const pts: Vector3[] = []
    for (let a = 0; a <= 100; a++) for (let r = 0; r <= 10; r++) for (let y = 0; y <= 20; y++) {
      const t = 0.5 + 1.7 * a / 100, h = 3 + r / 10
      pts.push(new Vector3(h * Math.sin(t), y / 10, h * Math.cos(t)))
    }
    const rng = seedRandom('ring'), n = new Vector3()
    let touched = 0
    for (let i = 0; i < 400; i++) {
      const p = new Vector3(6 * rng() - 0.5, 4 * rng() - 1, 9 * rng() - 4.5)
      const d = nearest(pts, p)
      if (d < 0.12) continue // inside, or too near for the sampling
      const depth = sphereRing(p, g, 1, n)
      if (depth === null) { expect(d).toBeGreaterThan(0.99); continue }
      touched++
      expect(1 - depth).toBeCloseTo(d, 1)
      // Pushed out along n by the depth, it just touches.
      expect(sphereRing(p.clone().addScaledVector(n, depth), g, 1 - 1e-9, new Vector3())).toBeNull()
    }
    expect(touched).toBeGreaterThan(40)
  })

  it('finds the nearest point of a dome, its slit open wherever it faces', () => {
    const g = { y: 0, r0: 16.5, r1: 17, slit: 3.2, sill: 1, back: 3 }, az = 1.1
    const pts: Vector3[] = []
    for (let i = 0; i <= 90; i++) for (let j = 0; j < 360; j++) for (const R of [16.5, 17]) {
      const e = i * DEG, a = j * DEG
      const q = new Vector3(R * Math.cos(e) * Math.sin(a), R * Math.sin(e), R * Math.cos(e) * Math.cos(a))
      if (Math.abs(q.x) < 3.2 && q.z > -3 && q.y > 1) continue
      pts.push(q.applyAxisAngle(new Vector3(0, 1, 0), az))
    }
    const rng = seedRandom('dome'), n = new Vector3()
    for (let i = 0; i < 300; i++) {
      const e = Math.asin(rng()), a = 2 * Math.PI * rng(), R = 15.3 + 2.9 * rng()
      const p = new Vector3(R * Math.cos(e) * Math.sin(a), R * Math.sin(e), R * Math.cos(e) * Math.cos(a))
      const d = nearest(pts, p)
      if (R > 16.4 && R < 17.1 && d < 0.5) continue
      const depth = sphereDome(p, g, az, 1, n)
      if (depth === null) expect(d).toBeGreaterThan(0.95)
      else expect(Math.abs(1 - depth - d)).toBeLessThan(0.12) // the samples are up to 0.2 m apart
    }
  })

  it('lets you fly in through the slit, and nowhere else', () => {
    const inside = (turn: number) => {
      const { w, s, b } = fresh()
      const az = pointingOf(w, s)!.slit + turn, e = 50 * DEG
      const d = new Vector3(Math.cos(e) * Math.sin(az), Math.sin(e), Math.cos(e) * Math.cos(az))
      const c = new Vector3(0, b.dome!.y, 0)
      place(w, b, c.clone().addScaledVector(d, 19).toArray() as Vec3)
      const v = new Vector3().addScaledVector(load(b.x), d.x).addScaledVector(load(b.y), d.y).addScaledVector(load(b.z), d.z)
      store(load(w.players.me.vel).addScaledVector(toInertial(HOME, worldTime(w), v), -8), w.players.me.vel)
      for (let i = 0; i < 120; i++) stepWorld(w)
      return localOf(w, b).distanceTo(c)
    }
    expect(inside(0)).toBeLessThan(13)
    expect(inside(Math.PI)).toBeGreaterThan(17.9)
  })
})

describe('the mount', () => {
  const observing = () => {
    const { w, s, b } = fresh()
    s.owner = 'me'
    b.powered = true
    // A star well up, away from the Sun.
    let star = { ra: 0, dec: 0 }
    for (let ra = 0; ra < 360; ra += 10) for (const dec of [-40, 0, 40]) {
      const id = `t${ra}${dec}`
      if (altitudeAt(HOME, worldTime(w), s.site, ra, dec) < 35 || altitudeAt(HOME, worldTime(w), s.site, ra, dec) > 70) continue
      const r = applyCommand(structuredClone(w), { type: 'observe', player: 'me', id, structureId: s.id,
        request: { frame: 'science', exposure: 600, ra, dec, rotation: 0 } })
      if (r.ok) star = { ra, dec }
    }
    expect(applyCommand(w, { type: 'observe', player: 'me', id: 'j', structureId: s.id,
      request: { frame: 'science', exposure: 600, ...star, rotation: 0 } })).toEqual({ ok: true })
    return { w, s, b, star, job: w.jobs.j }
  }

  it('has its polar axis on the celestial pole, which stays put as the world turns', () => {
    const { b } = fresh()
    const { poleRa, poleDec } = HOME.params.spin
    for (const t of [0, 5000, 20000]) {
      const d = localDirection(HOME, b, poleRa, poleDec, t)
      expect(Math.abs(d[0] * b.mount!.pole[0] + d[1] * b.mount!.pole[1] + d[2] * b.mount!.pole[2])).toBeCloseTo(1, 9)
    }
  })

  it('turns to the target at 2° a second before the exposure, then follows it, the slit in front', () => {
    const { w, s, star, job } = observing()
    const start = job.startTick / 120, end = job.endTick / 120
    expect(start - worldTime(w)).toBeCloseTo(job.slew!.seconds, 1)
    expect(job.slew!.seconds).toBeGreaterThan(3)
    expect(job.slew!.seconds).toBeLessThanOrEqual(90.1) // half a turn of the dome at most
    let last = pointingOf(w, s, worldTime(w))!
    for (let t = worldTime(w) + 0.5; t < start; t += 0.5) {
      const p = pointingOf(w, s, t)!
      expect(p.state).toBe('slewing')
      expect(Math.abs(Math.atan2(Math.sin(p.slit - last.slit), Math.cos(p.slit - last.slit)))).toBeLessThan(SLEW_RATE * 0.5 + 1e-9)
      last = p
    }
    for (const t of [start, start + 300, end - 1]) {
      const p = pointingOf(w, s, t)!
      expect(p.state).toBe('tracking')
      expect(Math.asin(p.dir[1]) / DEG).toBeCloseTo(altitudeAt(HOME, t, s.site, star.ra, star.dec), 6)
      expect(Math.sin(p.slit - Math.atan2(p.dir[0], p.dir[2]))).toBeCloseTo(0, 9)
    }
    // Arrived without a jump, and still once done.
    const a = load(pointingOf(w, s, start - 0.01)!.dir), z = load(pointingOf(w, s, start)!.dir)
    expect(a.angleTo(z)).toBeLessThan(0.1 * DEG)
    expect(pointingOf(w, s, end + 5000)).toEqual({ ...pointingOf(w, s, end)!, state: 'idle' })
  })

  it('needs power', () => {
    const { w, s, b } = fresh()
    s.owner = 'me'
    b.powered = false
    expect(applyCommand(w, { type: 'observe', player: 'me', id: 'j', structureId: s.id,
      request: { frame: 'bias', exposure: 0, ra: 0, dec: 0, rotation: 0 } })).toEqual({ ok: false, error: 'no power: throw the main breaker' })
  })
})

describe('saves from before the dome', () => {
  it('get the observatory on the same site, power and progress kept, and nobody left inside its walls', () => {
    const { w, s, b } = fresh()
    s.owner = 'me'
    place(w, b, [16.7, floorOf(b) + 1, 3]) // where the new wall is
    const old = JSON.parse(JSON.stringify(w))
    old.schema = 2
    old.structures[DERELICT_ID].building = {
      origin: b.origin, x: b.x, y: b.y, z: b.z, boxes: [], fixtures: [], interior: { c: [0, 0, 0], h: [1, 1, 1] }, powered: true,
    }
    const m = deserializeWorld(JSON.stringify(old))
    expect(m.schema).toBe(WORLD_SCHEMA)
    const nb = m.structures[DERELICT_ID].building!
    expect(nb.powered).toBe(true)
    expect(m.structures[DERELICT_ID].owner).toBe('me')
    expect(nb.dome).toEqual(b.dome)
    expect(load(nb.z).dot(load(b.z))).toBeCloseTo(1, 9)
    const l = localOf(m, nb)
    expect(Math.hypot(l.x, l.z)).toBeGreaterThan(O.outer + 1)
    for (let i = 0; i < 120; i++) stepWorld(m)
    expect(m.players.me.grounded).toBe(true)
  })
})

describe('saves from when there were small cameras', () => {
  it('leave the 4-metre telescope alone in the dome, and restart what was half done with the others', () => {
    const { w, s } = fresh()
    const best = s.condition!.bestFocus
    const old = JSON.parse(JSON.stringify(w))
    old.schema = 3
    old.structures[DERELICT_ID].instrumentId = 'starter-camera'
    old.structures[DERELICT_ID].condition.focuser = best + 0.06
    old.structures.tripod = { id: 'tripod', kind: 'telescope', owner: 'me', bodyId: s.bodyId, site: s.site, instrumentId: 'astrograph' }
    old.jobs.j = { id: 'j' }
    old.progress = {
      me: { 'first-light': ['find', 'power', 'clean', 'bias', 'flat'], parallax: ['build', 'calibrate'] },
      done: { 'first-light': ['find', 'power', 'clean', 'bias', 'flat', 'focus', 'science', 'extract', 'calibrate'] },
    }
    old.knowledge = { done: ['first-light'] }
    const m = deserializeWorld(JSON.stringify(old))
    expect(m.schema).toBe(WORLD_SCHEMA)
    expect(Object.keys(m.structures)).toEqual([DERELICT_ID, SMALL_DOME_ID]) // the small dome comes later (schema 5)
    expect(m.structures[DERELICT_ID].instrumentId).toBe('prime-focus')
    expect(m.structures[DERELICT_ID].condition!.focuser - best).toBeCloseTo(0.36, 2)
    expect(m.jobs).toEqual({})
    expect(m.progress.me).toEqual({ 'first-light': ['find', 'power', 'clean'] })
    expect(m.progress.done['first-light']).toHaveLength(9)
    expect(m.knowledge.done).toEqual(['first-light'])
  })
})
