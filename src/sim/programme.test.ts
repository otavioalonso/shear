import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { DAY, DEG } from './astro/constants'
import { vectorToRadec } from './astro/frames'
import { DERELICT_ID, SMALL_DOME_ID, SMALL_DOME_REQUIRES } from './derelict'
import { HOME, newHomeWorld } from './home'
import { floorOf, SMALL_DOME, toFixed, toLocal } from './observatory'
import { gapAfter, nextUp } from './programme'
import { SIM_DT } from './player'
import { corotatingVelocity, toBodyFixed, toInertial } from './body'
import { load, store } from './vec'
import {
  WORLD_SCHEMA, altitudeAt, applyCommand, canOperate, deserializeWorld, pointingOf, roomOf, serializeWorld, skipAhead, stepWorld, worldTime,
  type Command, type WorldState,
} from './world'

const RS_PUP = { name: 'RS Pup', ra: 123.27, dec: -34.58, exposure: 1 }
const V_CEN = { name: 'V Cen', ra: 218.14, dec: -56.89, exposure: 1 }
/** Never up at this observatory. */
const S_SGE = { name: 'S Sge', ra: 299.0, dec: 16.63, exposure: 1 }

function place(w: WorldState, id: string, local: [number, number, number]) {
  const b = w.structures[id].building!
  const p = toInertial(HOME, worldTime(w), toFixed(b, [local[0], floorOf(b) + local[1], local[2]]))
  store(p, w.players.me.pos)
  store(corotatingVelocity(HOME, p), w.players.me.vel)
  w.players.me.grounded = false
}

/** Both telescopes owned and powered, the player at rest in the small dome. */
function ready(): WorldState {
  const w = newHomeWorld('me')
  for (const id of [DERELICT_ID, SMALL_DOME_ID]) {
    w.structures[id].owner = 'me'
    w.structures[id].building!.powered = true
  }
  place(w, SMALL_DOME_ID, [0, 1.2, 2.5])
  for (let i = 0; i < 240; i++) stepWorld(w)
  return w
}

const programme = (over: Partial<Extract<Command, { type: 'programme' }>> = {}): Command => ({
  type: 'programme', player: 'me', id: 'p1', structureId: SMALL_DOME_ID, targets: [RS_PUP, V_CEN], visits: 5, interval: DAY, ...over,
})

describe('nextUp', () => {
  const site = newHomeWorld('me').structures[DERELICT_ID].site
  it('finds when a target rises, as altitudes worked out minute by minute do', () => {
    for (const g of [RS_PUP, V_CEN]) {
      for (const t0 of [0, 7000, 15000, 24000, 33000]) {
        const t = nextUp(HOME, site, g.ra, g.dec, t0, 600)!
        expect(t).toBeGreaterThanOrEqual(t0)
        for (const dt of [0, 300, 600]) expect(altitudeAt(HOME, t + dt, site, g.ra, g.dec)).toBeGreaterThan(14.99)
        // No earlier start would have done.
        for (let s = t0; s < t - 60; s += 60) {
          expect(Math.min(altitudeAt(HOME, s, site, g.ra, g.dec), altitudeAt(HOME, s + 600, site, g.ra, g.dec))).toBeLessThan(15)
        }
      }
    }
  })
  it('knows what never rises', () => expect(nextUp(HOME, site, S_SGE.ra, S_SGE.dec, 0, 60)).toBeNull())
})

describe('observing programmes', () => {
  it('space their visits unevenly, the interval apart on average', () => {
    const gaps = Array.from({ length: 50 }, (_, k) => gapAfter(100, k + 1))
    expect(gaps.reduce((a, b) => a + b) / 50).toBeCloseTo(100, -0.5)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(50)
    expect(Math.max(...gaps)).toBeLessThan(150)
    expect(new Set(gaps.map(g => Math.round(g))).size).toBeGreaterThan(30)
  })

  it('visits every target the times asked, spaced as asked, each well up', () => {
    const w = ready()
    expect(applyCommand(w, programme())).toEqual({ ok: true })
    expect(skipAhead(w, Math.round((8 * DAY) / SIM_DT))).toEqual({ ok: true })
    const jobs = Object.values(w.jobs)
    expect(jobs).toHaveLength(10)
    expect(w.programmes).toEqual({}) // finished, so gone
    const s = w.structures[SMALL_DOME_ID]
    for (const g of [RS_PUP, V_CEN]) {
      const mine = jobs.filter(j => j.request.target === g.name).sort((a, b) => a.startTick - b.startTick)
      expect(mine).toHaveLength(5)
      for (const j of mine) expect(altitudeAt(HOME, j.startTick * SIM_DT, s.site, g.ra, g.dec)).toBeGreaterThan(14)
      for (let i = 1; i < 5; i++) {
        const gap = (mine[i].startTick - mine[i - 1].startTick) * SIM_DT
        // Slews of up to 90 s make starts vary; waiting for a rise adds at most the 9.5 h day.
        expect(gap).toBeGreaterThan(gapAfter(DAY, i) - 120)
        expect(gap).toBeLessThan(gapAfter(DAY, i) + 9.5 * 3600)
      }
    }
    // One exposure at a time.
    const byStart = jobs.sort((a, b) => a.startTick - b.startTick)
    for (let i = 1; i < byStart.length; i++) expect(byStart[i].startTick).toBeGreaterThanOrEqual(byStart[i - 1].endTick)
  })

  it('takes the same exposures whether time runs or is skipped', () => {
    const run = ready()
    // Two fields up now: overhead, and 20° from there.
    const up = toInertial(HOME, worldTime(run), load(run.structures[SMALL_DOME_ID].site)).normalize()
    const targets = [0, 0.35].map((a, i) => {
      const { ra, dec } = vectorToRadec(up.clone().add(new Vector3(0, -a, 0)).normalize().applyMatrix3(HOME.inertialToIcrs))
      return { name: `field ${i}`, ra: ra / DEG, dec: dec / DEG, exposure: 2 }
    })
    const quick = programme({ targets, visits: 3, interval: 60 })
    applyCommand(run, quick)
    const skip = deserializeWorld(serializeWorld(run)), hops = deserializeWorld(serializeWorld(run))
    const N = 60_000 // 500 s
    for (let i = 0; i < N; i++) stepWorld(run)
    skipAhead(skip, N)
    for (let i = 0; i < 6; i++) skipAhead(hops, N / 6)
    expect(Object.keys(run.jobs).length).toBeGreaterThan(2)
    expect(skip.jobs).toEqual(run.jobs)
    expect(hops.jobs).toEqual(run.jobs)
    expect(skip.programmes).toEqual(run.programmes)
  }, 60_000)

  it('refuses what cannot be done, and can be stopped', () => {
    const w = ready()
    const err = (c: Command) => (applyCommand(w, c) as { error?: string }).error
    expect(err(programme({ targets: [S_SGE] }))).toMatch(/never rises/)
    expect(err(programme({ targets: [] }))).toMatch(/targets/)
    expect(err(programme({ visits: 1000 }))).toMatch(/visits/)
    expect(err(programme({ targets: [{ ...RS_PUP, exposure: NaN }] }))).toMatch(/bad target/)
    expect(err(programme())).toBeUndefined()
    expect(err(programme({ id: 'p2' }))).toMatch(/already/)
    // The big telescope is free meanwhile.
    expect(err(programme({ id: 'p3', structureId: DERELICT_ID }))).toBeUndefined()
    expect(err({ type: 'stop-programme', player: 'me', id: 'p1' })).toBeUndefined()
    skipAhead(w, 1000)
    expect(Object.values(w.jobs).every(j => j.programme === 'p3')).toBe(true)
  })
})

describe('the small dome', () => {
  it('opens to whoever has finished First Light', () => {
    const w = newHomeWorld('me')
    place(w, SMALL_DOME_ID, [0, 1.2, 2.5])
    const claim: Command = { type: 'claim', player: 'me', structureId: SMALL_DOME_ID }
    expect(applyCommand(w, claim)).toEqual({ ok: false, error: 'it is locked' })
    w.knowledge.me = [...SMALL_DOME_REQUIRES]
    expect(applyCommand(w, claim)).toEqual({ ok: true })
  })

  it('stands beside the great one, and you can walk in and work both telescopes from there', () => {
    const w = ready()
    const small = w.structures[SMALL_DOME_ID], big = w.structures[DERELICT_ID]
    expect(load(small.site).distanceTo(load(big.site))).toBeLessThan(70)
    expect(roomOf(w, small, 'me')).toBe('dome')
    expect(w.players.me.grounded).toBe(true)
    expect(canOperate(w, big, 'me') && canOperate(w, small, 'me')).toBe(true)
    // Out through the door and back.
    const b = small.building!
    const heading = (sign: number) => toInertial(HOME, worldTime(w), load(b.z).multiplyScalar(sign)).toArray() as [number, number, number]
    const z = () => toLocal(b, toBodyFixed(HOME, worldTime(w), load(w.players.me.pos))).z
    const out = heading(1)
    for (let i = 0; i < 5 * 120; i++) stepWorld(w, { me: { forward: 1, heading: out } })
    expect(z()).toBeGreaterThan(SMALL_DOME.outer + 3)
    expect(canOperate(w, big, 'me')).toBe(false)
    const back = heading(-1)
    for (let i = 0; i < 6 * 120 && z() > 2.5; i++) stepWorld(w, { me: { forward: 1, heading: back } })
    expect(roomOf(w, small, 'me')).toBe('dome')
  })

  it('is added to a save from before it (schema 4), and nothing else changes', () => {
    const now = newHomeWorld('me')
    const old = JSON.parse(serializeWorld(now))
    old.schema = 4
    delete old.programmes
    delete old.structures[SMALL_DOME_ID]
    old.bodies.home.terrain.pads.pop() // nor was its site graded
    const m = deserializeWorld(JSON.stringify(old))
    expect(m.schema).toBe(WORLD_SCHEMA)
    expect(m).toEqual(JSON.parse(serializeWorld(now)))
    expect(pointingOf(m, m.structures[SMALL_DOME_ID])!.state).toBe('idle')
  })
})
