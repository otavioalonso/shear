import { describe, it, expect } from 'vitest'
import { DEG } from './astro/constants'
import { vectorToRadec } from './astro/frames'
import { corotatingVelocity, toInertial } from './body'
import { DERELICT_ID, MOSAIC_INSTRUMENT } from './derelict'
import { HOME, newHomeWorld } from './home'
import { OBSERVATORY, floorOf, toFixed } from './observatory'
import { SIM_DT } from './player'
import { load, store } from './vec'
import {
  READOUT, SPLITS, WORLD_SCHEMA, altitudeAt, applyCommand, deserializeWorld, durationOf, serializeWorld, worldTime,
  type Command, type ObservationRequest, type WorldState,
} from './world'

/** The great telescope owned and powered, the player on the observing floor, First Light done. */
function ready(): WorldState {
  const w = newHomeWorld('me')
  const s = w.structures[DERELICT_ID], b = s.building!
  s.owner = 'me'
  b.powered = true
  w.knowledge.me = ['calibrated-imaging']
  stand(w)
  return w
}
/** On the observing floor by the telescope, now (the world turns). */
function stand(w: WorldState) {
  const b = w.structures[DERELICT_ID].building!
  const p = toInertial(HOME, worldTime(w), toFixed(b, [0, floorOf(b) + OBSERVATORY.observing + 1, 7]))
  store(p, w.players.me.pos)
  store(corotatingVelocity(HOME, p), w.players.me.vel)
}
const mount = (instrumentId: string): Command => ({ type: 'mount-camera', player: 'me', structureId: DERELICT_ID, instrumentId })
/** Straight up from the telescope: well placed for the next minutes, if the Sun is not there. */
function overhead(w: WorldState) {
  const { ra, dec } = vectorToRadec(toInertial(HOME, worldTime(w), load(w.structures[DERELICT_ID].site)).applyMatrix3(HOME.inertialToIcrs))
  return { ra: ra / DEG, dec: dec / DEG }
}
const observe = (w: WorldState, id: string, r: Partial<ObservationRequest>, filters?: string[]): Command => ({
  type: 'observe', player: 'me', id, structureId: DERELICT_ID, filters,
  request: { frame: 'calibration', exposure: 5, ...overhead(w), rotation: 0, ...r },
})

describe('changing cameras', () => {
  it('takes knowledge, power, being there, and an idle telescope', () => {
    const w = ready()
    const s = w.structures[DERELICT_ID]
    w.knowledge.me = []
    expect(applyCommand(w, mount(MOSAIC_INSTRUMENT))).toEqual({ ok: false, error: 'learn the old camera first' })
    w.knowledge.me = ['calibrated-imaging']
    s.building!.powered = false
    expect(applyCommand(w, mount(MOSAIC_INSTRUMENT)).ok).toBe(false)
    s.building!.powered = true
    expect(applyCommand(w, mount('cassegrain-09'))).toEqual({ ok: false, error: 'no such camera here' })
    expect(applyCommand(w, observe(w, 'old', { frame: 'flat' })).ok).toBe(true)
    expect(applyCommand(w, mount(MOSAIC_INSTRUMENT))).toEqual({ ok: false, error: 'telescope busy' })
    w.tick = w.jobs.old.endTick
    stand(w)
    expect(applyCommand(w, mount(MOSAIC_INSTRUMENT)).ok).toBe(true)
    expect(s.instrumentId).toBe(MOSAIC_INSTRUMENT)
    // Frames remember the camera that took them.
    expect(w.jobs.old.instrumentId).toBe('prime-focus')
    // From afar it cannot be done.
    w.players.me.pos = [HOME.radius * 2, 0, 0]
    expect(applyCommand(w, mount('prime-focus'))).toEqual({ ok: false, error: 'too far away' })
  })
})

describe('the filter wheel', () => {
  it('takes one exposure after another, a readout apart, never two at once', () => {
    const w = ready()
    expect(applyCommand(w, mount(MOSAIC_INSTRUMENT)).ok).toBe(true)
    expect(applyCommand(w, observe(w, 'cal', {}, ['g', 'r', 'i', 'z'])).ok).toBe(true)
    const jobs = ['g', 'r', 'i', 'z'].map(f => w.jobs[`cal.${f}`])
    jobs.forEach((j, k) => {
      expect(j.request.filter).toBe('griz'[k])
      expect(j.instrumentId).toBe(MOSAIC_INSTRUMENT)
      expect((j.endTick - j.startTick) * SIM_DT).toBeCloseTo(durationOf(j.request), 1)
      if (k) expect((j.startTick - jobs[k - 1].endTick) * SIM_DT).toBeGreaterThanOrEqual(READOUT - 0.01)
    })
    expect(applyCommand(w, observe(w, 'again', {}, ['g']))).toEqual({ ok: false, error: 'telescope busy' })
  })
  it('belongs to the mosaic camera only', () => {
    const w = ready()
    expect(applyCommand(w, observe(w, 'a', { frame: 'flat' }, ['g'])).ok).toBe(false)
    expect(applyCommand(w, observe(w, 'b', {})).ok).toBe(false)
    applyCommand(w, mount(MOSAIC_INSTRUMENT))
    expect(applyCommand(w, observe(w, 'c', { frame: 'flat' }, ['g'])).ok).toBe(false)
    expect(applyCommand(w, observe(w, 'd', {}))).toEqual({ ok: false, error: 'choose a filter' })
    expect(applyCommand(w, observe(w, 'e', {}, ['g', 'g'])).ok).toBe(false)
    expect(applyCommand(w, {
      type: 'programme', player: 'me', id: 'p', structureId: DERELICT_ID, visits: 1, interval: 3600,
      targets: [{ name: 'x', ...overhead(w), exposure: 1 }],
    })).toEqual({ ok: false, error: 'programmes need the old camera: mount it first' })
  })
  it('splits science exposures, with a readout between the parts', () => {
    const r: ObservationRequest = { frame: 'science', exposure: 120, ra: 0, dec: 0, rotation: 0 }
    expect(durationOf(r)).toBe(120)
    expect(durationOf({ ...r, filter: 'g' })).toBe(120 + (SPLITS - 1) * READOUT)
  })
})

describe('a save from before the mosaic camera (schema 5)', () => {
  it('gets the crate and the camera in it, and its jobs their camera', () => {
    const w = ready()
    applyCommand(w, observe(w, 'old', { frame: 'flat' }))
    const old = JSON.parse(serializeWorld(w))
    old.schema = 5
    const s = old.structures[DERELICT_ID]
    delete s.cameras
    s.building.boxes = s.building.boxes.filter((b: { part: string }) => b.part !== 'crate')
    delete old.jobs.old.instrumentId
    const m = deserializeWorld(JSON.stringify(old))
    expect(m.schema).toBe(WORLD_SCHEMA)
    expect(m).toEqual(JSON.parse(serializeWorld(w)))
    expect(m.structures[DERELICT_ID].building!.boxes.filter(b => b.part === 'crate')).toHaveLength(1)
    expect(altitudeAt(HOME, worldTime(m), m.structures[DERELICT_ID].site, overhead(m).ra, overhead(m).dec)).toBeGreaterThan(85)
  })
})
