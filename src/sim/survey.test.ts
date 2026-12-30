import { describe, it, expect } from 'vitest'
import { DEG } from './astro/constants'
import { radecToVector } from './astro/frames'
import { corotatingVelocity, toInertial } from './body'
import { DERELICT_ID, MOSAIC_INSTRUMENT } from './derelict'
import { HOME, newHomeWorld } from './home'
import { floorOf, toFixed } from './observatory'
import { SIM_DT } from './player'
import { FIELD_STEP, fieldPlace, fieldPointing } from './survey'
import { fromPlane, northOnPlane, toPlane } from './sky/patch'
import { store } from './vec'
import {
  WORLD_SCHEMA, altitudeAt, applyCommand, deserializeWorld, fieldTime, fieldsTaken, pointingOf, serializeWorld, skipAhead, stepWorld, worldTime,
  type Command, type WorldState,
} from './world'

function ready(): WorldState {
  const w = newHomeWorld('me'), s = w.structures[DERELICT_ID], b = s.building!
  s.owner = 'me'; b.powered = true; s.instrumentId = MOSAIC_INSTRUMENT
  const p = toInertial(HOME, worldTime(w), toFixed(b, [6, floorOf(b) + 1.2, 2.5]))
  store(p, w.players.me.pos); store(corotatingVelocity(HOME, p), w.players.me.vel)
  w.players.me.grounded = false
  for (let i = 0; i < 240; i++) stepWorld(w)
  return w
}
const start = (over: Partial<Extract<Command, { type: 'survey' }>> = {}): Command => ({
  type: 'survey', player: 'me', id: 's1', structureId: DERELICT_ID, filters: ['g', 'r', 'i', 'z'], exposure: 300, across: 10, ...over,
})

describe('the patch of sky', () => {
  it('lies flat with its area kept, and back again', () => {
    for (const [x, y] of [[0, 0], [0.2, -0.1], [-0.24, 0.24]]) {
      const [a, b] = toPlane(fromPlane(x, y))!
      expect(a).toBeCloseTo(x, 12); expect(b).toBeCloseTo(y, 12)
      const d = 1e-4, u = fromPlane(x, y), e = fromPlane(x + d, y).sub(u), f = fromPlane(x, y + d).sub(u)
      expect(e.cross(f).length() / d ** 2).toBeCloseTo(1, 3)
    }
    // North is up in the middle, and leans towards it from the sides.
    expect(northOnPlane(fromPlane(0, 0))).toBeCloseTo(0, 9)
    expect(Math.abs(northOnPlane(fromPlane(0.2, 0)))).toBeGreaterThan(0.05)
  })
  it('is tiled by the camera field by field', () => {
    // Neighbours are one field apart, and the detector's sides line up with the plane's.
    const a = fieldPointing(57, 0), b = fieldPointing(57, 57), u = radecToVector(a.ra * DEG, a.dec * DEG)
    expect(u.angleTo(radecToVector(b.ra * DEG, b.dec * DEG)) / DEG).toBeCloseTo(FIELD_STEP, 1)
    const [x, y] = fieldPlace(57, 0), up = fromPlane(x, y + 1e-4), pa = a.rotation * DEG
    const north = radecToVector(a.ra * DEG, a.dec * DEG + 1e-4).sub(u), east = radecToVector(a.ra * DEG + 1e-4, a.dec * DEG).sub(u).normalize()
    const way = up.sub(u)
    expect(Math.atan2(way.dot(east), way.dot(north.normalize()))).toBeCloseTo(pa, 1)
  })
})

describe('a survey', () => {
  it('works through its fields, each while it is up, one after the other', () => {
    const w = ready(), s = w.structures[DERELICT_ID]
    expect(applyCommand(w, start())).toEqual({ ok: true })
    const v = w.surveys.s1, seen = new Set<number>()
    let last = 0
    for (let i = 0; i < 400 && v.running; i++) {
      expect(skipAhead(w, Math.round(900 / SIM_DT)).ok).toBe(true)
      const j = w.jobs['s1.now']
      if (!j || seen.has(v.done.length)) continue
      seen.add(v.done.length)
      expect(j.startTick).toBeGreaterThanOrEqual(last); last = j.endTick
      for (const tick of [j.startTick, j.endTick]) expect(altitudeAt(HOME, tick * SIM_DT, s.site, j.request.ra, j.request.dec)).toBeGreaterThan(14.9)
    }
    expect(v.running).toBe(false)
    expect(new Set(v.done).size).toBe(100)
    // 100 fields of 1460 s are 41 hours; the patch is up a little over a third of the time.
    expect(fieldTime(v)).toBe(1460)
    const days = (last * SIM_DT) / 86400
    expect(days).toBeGreaterThan(3); expect(days).toBeLessThan(7)
  })
  it('comes out the same whether time runs or is skipped, and after a save', () => {
    const a = ready()
    applyCommand(a, start())
    let b = deserializeWorld(serializeWorld(a))
    skipAhead(a, 9_000_000)
    for (let k = 0; k < 9; k++) { skipAhead(b, 1_000_000); b = deserializeWorld(serializeWorld(b)) }
    expect(b.surveys).toEqual(a.surveys)
    expect(b.jobs['s1.now'].startTick).toBe(a.jobs['s1.now'].startTick)
    expect(a.surveys.s1.done.length).toBeGreaterThan(10)
    // Step by step over the start of a field.
    const c = deserializeWorld(serializeWorld(a)), d = deserializeWorld(serializeWorld(a)), ticks = a.surveys.s1.wake - a.tick + 5
    if (ticks < 300_000) { skipAhead(c, ticks - 60); skipAhead(d, ticks - 60); for (let k = 0; k < 60; k++) stepWorld(c); skipAhead(d, 60); expect(c.surveys).toEqual(d.surveys) }
  })
  it('keeps the telescope, gives it back when stopped, and goes on later', () => {
    const w = ready()
    applyCommand(w, start())
    skipAhead(w, 6_000_000)
    const v = w.surveys.s1
    const other: Command = { type: 'mount-camera', player: 'me', structureId: DERELICT_ID, instrumentId: 'prime-focus' }
    const look: Command = { type: 'observe', player: 'me', id: 'x', structureId: DERELICT_ID, filters: ['r'], request: { frame: 'calibration', exposure: 5, ra: 0, dec: 0, rotation: 0 } }
    expect(applyCommand(w, look).ok).toBe(false)
    expect(applyCommand(w, other).ok).toBe(false)
    expect(applyCommand(w, start({ id: 's2' })).ok).toBe(false)
    // Into the middle of a field: it is not kept.
    skipAhead(w, w.jobs['s1.now'].endTick > w.tick ? 1 : v.wake - w.tick + 60_000)
    const had = v.done.length, taken = fieldsTaken(w, v)
    expect(taken).toBe(had - 1)
    expect(applyCommand(w, { type: 'stop-survey', player: 'me', id: 's1' }).ok).toBe(true)
    expect(v.done.length).toBe(taken)
    expect(pointingOf(w, w.structures[DERELICT_ID])!.state).toBe('idle')
    expect(applyCommand(w, look)).toEqual({ ok: true })
    skipAhead(w, 60_000)
    expect(v.done.length).toBe(taken)
    expect(applyCommand(w, start())).toEqual({ ok: true })
    skipAhead(w, 200_000_000)
    expect(v.done.length).toBe(100)
    expect(applyCommand(w, start()).ok).toBe(false)
  })
  it('takes a whole year of it in a moment', () => {
    const w = ready()
    applyCommand(w, start({ across: 57 }))
    const t = performance.now()
    skipAhead(w, Math.round((399 * 86400) / SIM_DT))
    expect(w.surveys.s1.done.length).toBe(57 * 57)
    expect(performance.now() - t).toBeLessThan(5000)
  })
  it('is refused without the mosaic camera or with nonsense, and old worlds learn of it', () => {
    const w = ready()
    expect(applyCommand(w, start({ across: 11 })).ok).toBe(false)
    expect(applyCommand(w, start({ exposure: 5 })).ok).toBe(false)
    expect(applyCommand(w, start({ filters: ['r', 'r'] })).ok).toBe(false)
    w.structures[DERELICT_ID].instrumentId = 'prime-focus'
    expect(applyCommand(w, start()).ok).toBe(false)
    const old = JSON.parse(serializeWorld(w)); delete old.surveys; old.schema = 8
    const m = deserializeWorld(JSON.stringify(old))
    expect(m.schema).toBe(WORLD_SCHEMA); expect(m.surveys).toEqual({})
  })
})
