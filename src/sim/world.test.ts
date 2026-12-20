import { describe, it, expect } from 'vitest'
import { ASTEROID_PARAMS } from './asteroid'
import { getBody } from './body'
import type { PlayerInput } from './player'
import { advance, createRunner, displayPos } from './runner'
import { extrapolate, snapshotPlayer } from './snapshot'
import {
  addPlayer, createWorld, deserializeWorld, serializeWorld, stepWorld, WORLD_SCHEMA,
  type Inputs, type WorldState,
} from './world'

const body = getBody(ASTEROID_PARAMS)

/** A scripted input sequence for two players: walk, jump, thrust, coast. */
function script(tick: number, world: WorldState): Inputs {
  const out: Inputs = {}
  for (const [i, id] of ['alice', 'bob'].entries()) {
    const p = world.players[id]
    const t = tick + 200 * i
    const input: Partial<PlayerInput> = { heading: p.heading }
    if (t % 1200 < 300) input.forward = 1
    if (t % 1200 >= 300 && t % 1200 < 500) input.jet = true
    if (t % 1200 >= 400 && t % 1200 < 700) input.right = 1
    out[id] = input
  }
  return out
}

function newWorld(): WorldState {
  const w = createWorld([ASTEROID_PARAMS])
  addPlayer(w, 'alice', 'asteroid', [0, 1, 0])
  addPlayer(w, 'bob', 'asteroid', [0.5, 0.5, -0.7])
  return w
}

function runTicks(w: WorldState, n: number) {
  for (let i = 0; i < n; i++) stepWorld(w, script(w.tick, w))
}

describe('world', () => {
  it('is deterministic: same start and inputs give bit-identical state', () => {
    const a = newWorld()
    const b = newWorld()
    runTicks(a, 3000)
    runTicks(b, 3000)
    expect(serializeWorld(a)).toBe(serializeWorld(b))
    expect(a.tick).toBe(3000)
  })

  it('save and load mid-run continue exactly as if never saved', () => {
    const a = newWorld()
    runTicks(a, 1500)
    const b = deserializeWorld(serializeWorld(a))
    runTicks(a, 1500)
    runTicks(b, 1500)
    expect(serializeWorld(b)).toBe(serializeWorld(a))
  })

  it('rejects saves from a newer game and malformed worlds', () => {
    const w = newWorld()
    expect(() => deserializeWorld(JSON.stringify({ ...w, schema: WORLD_SCHEMA + 1 }))).toThrow(/newer/)
    const broken = JSON.parse(serializeWorld(w))
    broken.players.alice.pos = [0, 'x', 0]
    expect(() => deserializeWorld(JSON.stringify(broken))).toThrow(/player alice/)
    expect(() => deserializeWorld('{"tick": 0}')).toThrow(/schema/)
  })

  it('players without input this tick just coast or stand', () => {
    const w = newWorld()
    const before = serializeWorld(w)
    stepWorld(w, {})
    const a = JSON.parse(before).players.alice.pos
    expect(Math.hypot(...w.players.alice.pos.map((x, i) => x - a[i]))).toBeLessThan(1e-6)
  })
})

describe('runner', () => {
  it('gives the same motion at different frame rates', () => {
    const results = [1 / 30, 1 / 60, 1 / 144].map((frame) => {
      const w = newWorld()
      const r = createRunner(w)
      let alpha = 0
      const frames = Math.round(5 / frame)
      for (let i = 0; i < frames; i++) alpha = advance(r, frame, (tick) => script(tick, w))
      return displayPos(r, 'bob', alpha)
    })
    const d = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
    expect(d(results[0], results[1])).toBeLessThan(0.1)
    expect(d(results[1], results[2])).toBeLessThan(0.1)
  })
})

describe('snapshots', () => {
  it('extrapolate a coasting player exactly along its orbit', () => {
    const w = newWorld()
    const p = w.players.alice
    p.pos = [0, 1300, 0]
    p.vel = [Math.sqrt(body.mu / 1300) * 0.9, 0, 0]
    p.grounded = false
    const snap = snapshotPlayer(p, w.tick)
    for (let i = 0; i < 1200; i++) stepWorld(w, {})
    const guess = extrapolate(snap, body, w.tick)
    const d = Math.hypot(...guess.pos.map((x, i) => x - w.players.alice.pos[i]))
    expect(d).toBeLessThan(1e-6)
  })

  it('survive a JSON round trip (what a network would do)', () => {
    const w = newWorld()
    const snap = snapshotPlayer(w.players.bob, w.tick)
    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap)
  })
})
