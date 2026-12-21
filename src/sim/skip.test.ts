import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ASTEROID_PARAMS } from './asteroid'
import { DAY } from './astro/constants'
import { corotatingVelocity, getBody, toBodyFixed } from './body'
import { SIM_DT } from './player'
import { advance, createRunner, submit } from './runner'
import {
  addPlayer, applyCommand, cannotSkip, createWorld, deserializeWorld, serializeWorld, skipAhead, stepWorld,
  worldTime, MAX_WAIT, type WorldState,
} from './world'
import { load } from './vec'

const body = getBody(ASTEROID_PARAMS)

/** Two players standing still, settled on the ground for a few seconds. */
function restingWorld(): WorldState {
  const w = createWorld([ASTEROID_PARAMS])
  addPlayer(w, 'alice', 'asteroid', [0, 1, 0])
  addPlayer(w, 'bob', 'asteroid', [0.5, 0.5, -0.7])
  for (let i = 0; i < 600; i++) stepWorld(w)
  return w
}

const fixed = (w: WorldState, id: string) =>
  toBodyFixed(body, worldTime(w), load(w.players[id].pos))
const relativeSpeed = (w: WorldState, id: string) => {
  const p = load(w.players[id].pos)
  return load(w.players[id].vel).sub(corotatingVelocity(body, p, new Vector3())).length()
}

describe('skipping ahead', () => {
  it('lands where stepping tick by tick lands', () => {
    const stepped = restingWorld()
    const jumped = deserializeWorld(serializeWorld(stepped))
    const N = 12_000 // 100 s, a fair fraction of a degree of spin
    for (let i = 0; i < N; i++) stepWorld(stepped)
    expect(skipAhead(jumped, N)).toEqual({ ok: true })
    expect(jumped.tick).toBe(stepped.tick)
    for (const id of ['alice', 'bob']) {
      // Same place on the body, to well under a millimetre...
      expect(fixed(jumped, id).distanceTo(fixed(stepped, id))).toBeLessThan(1e-4)
      // ...the same inertial position and velocity (the ground's)...
      expect(load(jumped.players[id].pos).distanceTo(load(stepped.players[id].pos))).toBeLessThan(1e-4)
      expect(load(jumped.players[id].vel).distanceTo(load(stepped.players[id].vel))).toBeLessThan(1e-5)
      // ...still standing.
      expect(jumped.players[id].grounded).toBe(true)
    }
  })

  it('keeps players on the same spot of the body across a year, standing still afterwards', () => {
    const w = restingWorld()
    const before = { a: fixed(w, 'alice'), b: fixed(w, 'bob') }
    const ticks = Math.round((365 * DAY) / SIM_DT)
    expect(applyCommand(w, { type: 'wait', player: 'alice', seconds: 365 * DAY })).toEqual({ ok: true })
    expect(w.tick).toBe(600 + ticks)
    expect(fixed(w, 'alice').distanceTo(before.a)).toBeLessThan(1e-6)
    expect(fixed(w, 'bob').distanceTo(before.b)).toBeLessThan(1e-6)
    // The world carries on normally: a second of stepping leaves them where they stand.
    for (let i = 0; i < 120; i++) stepWorld(w)
    expect(fixed(w, 'alice').distanceTo(before.a)).toBeLessThan(1e-3)
    expect(relativeSpeed(w, 'alice')).toBeLessThan(1e-3)
  })

  it('finishes exposures in progress, as stepping would', () => {
    const w = restingWorld()
    w.structures.scope = { id: 'scope', kind: 'telescope', owner: 'alice', bodyId: 'asteroid', site: [0, 1000, 0] }
    w.jobs.j = {
      id: 'j', kind: 'observation', owner: 'alice', structureId: 'scope', startTick: w.tick, endTick: w.tick + 1200,
      request: { frame: 'bias', exposure: 0, ra: 0, dec: 0, rotation: 0 },
    }
    expect(skipAhead(w, 5000)).toEqual({ ok: true })
    expect(w.jobs.j.endTick).toBeLessThanOrEqual(w.tick)
    expect(w.jobs.j.startTick).toBe(600) // unchanged: the image depends only on the job
  })

  it('refuses while anyone is airborne or moving, and changes nothing', () => {
    const w = restingWorld()
    for (let i = 0; i < 30; i++) stepWorld(w, { bob: { jet: true } })
    expect(w.players.bob.grounded).toBe(false)
    const saved = serializeWorld(w)
    expect(cannotSkip(w)).toMatch(/bob/)
    const r = applyCommand(w, { type: 'wait', player: 'alice', seconds: DAY })
    expect(r.ok).toBe(false)
    expect(serializeWorld(w)).toBe(saved)

    const walking = restingWorld()
    for (let i = 0; i < 60; i++) stepWorld(walking, { alice: { forward: 1 } })
    expect(walking.players.alice.grounded).toBe(true)
    expect(cannotSkip(walking)).toMatch(/alice is moving/)
  })

  it('refuses nonsense durations', () => {
    const w = restingWorld()
    for (const seconds of [0, -5, NaN, MAX_WAIT * 2]) {
      expect(applyCommand(w, { type: 'wait', player: 'alice', seconds }).ok).toBe(false)
    }
    expect(applyCommand(w, { type: 'wait', player: 'nobody', seconds: 10 }).ok).toBe(false)
    expect(w.tick).toBe(600)
  })

  it('goes through the runner without smearing the interpolated view', () => {
    const w = restingWorld()
    const runner = createRunner(w)
    let result: unknown = null
    submit(runner, { type: 'wait', player: 'alice', seconds: 30 * DAY }, r => { result = r })
    advance(runner, SIM_DT * 1.5, () => ({}))
    expect(result).toEqual({ ok: true })
    expect(w.tick).toBe(600 + Math.round((30 * DAY) / SIM_DT) + 1)
    // Nothing to interpolate across the jump: the previous position is the current one.
    expect(runner.prevPos.alice).toEqual(w.players.alice.pos)
  })
})
