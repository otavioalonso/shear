import { describe, it, expect } from 'vitest'
import { ASTEROID_PARAMS } from './asteroid'
import { getBody } from './body'
import type { PlayerInput } from './player'
import { advance, createRunner, displayPos } from './runner'
import { extrapolate, snapshotPlayer } from './snapshot'
import {
  addPlayer, altitudeAt, applyCommand, createWorld, deserializeWorld, serializeWorld, stepWorld, worldTime,
  WORLD_SCHEMA, type Inputs, type WorldState,
} from './world'
import { toBodyFixed } from './body'
import { vectorToRadec } from './astro/frames'
import { load } from './vec'
import { Vector3 } from 'three'
import { newTiles } from './tiles'
import { factoryBoard } from './circuit'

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

  it('players without input this tick stand still on the turning ground', () => {
    const w = newWorld()
    const before = toBodyFixed(body, 0, load(w.players.alice.pos))
    for (let i = 0; i < 600; i++) stepWorld(w, {})
    const after = toBodyFixed(body, worldTime(w), load(w.players.alice.pos))
    expect(after.distanceTo(before)).toBeLessThan(1e-3)
  })

  it('migrates a schema 1 save: same place on the body, new fields present', () => {
    const v1 = {
      schema: 1, tick: 5000,
      bodies: { asteroid: { id: 'asteroid', radius: 1000, mu: ASTEROID_PARAMS.mu, terrain: ASTEROID_PARAMS.terrain } },
      players: { local: { id: 'local', bodyId: 'asteroid', pos: [0, 1003, 0], vel: [0, 0, 0], grounded: true, heading: [1, 0, 0] } },
    }
    const w = deserializeWorld(JSON.stringify(v1))
    expect(w.schema).toBe(WORLD_SCHEMA)
    expect(w.structures).toEqual({})
    // The body is unrotated at the saved tick, so the saved position is still above the same ground.
    const b = getBody(w.bodies.asteroid)
    const p = new Vector3(5, 0, 0)
    expect(toBodyFixed(b, worldTime(w), p).distanceTo(p)).toBeLessThan(1e-9)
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
  it('extrapolate a grounded player along with the turning ground', () => {
    const w = newWorld()
    const snap = snapshotPlayer(w.players.bob, w.tick)
    for (let i = 0; i < 1200; i++) stepWorld(w, {})
    const guess = extrapolate(snap, body, w.tick)
    const d = Math.hypot(...guess.pos.map((x, i) => x - w.players.bob.pos[i]))
    expect(d).toBeLessThan(1e-3)
  })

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

describe('commands', () => {
  /** An ICRS direction straight overhead of alice now. */
  function zenith(w: WorldState) {
    const up = load(w.players.alice.pos).normalize().applyMatrix3(body.inertialToIcrs)
    const { ra, dec } = vectorToRadec(up)
    return { ra: ra * 180 / Math.PI, dec: dec * 180 / Math.PI }
  }

  /** Give alice a plain telescope where she stands. */
  const telescope = (w: ReturnType<typeof newWorld>) => {
    const p = w.players.alice
    const site = toBodyFixed(body, worldTime(w), load(p.pos))
    w.structures.scope1 = { id: 'scope1', kind: 'telescope', owner: 'alice', bodyId: p.bodyId, site: [site.x, site.y, site.z], instrumentId: 'x' }
  }

  it('schedules exposures on your own telescope, once each', () => {
    const w = newWorld()
    telescope(w)
    const z = zenith(w)
    expect(altitudeAt(body, worldTime(w), w.structures.scope1.site, z.ra, z.dec)).toBeGreaterThan(80)
    const request = { frame: 'bias' as const, exposure: 0, ra: z.ra, dec: z.dec, rotation: 0 }
    expect(applyCommand(w, { type: 'observe', player: 'alice', id: 'j1', structureId: 'scope1', request }).ok).toBe(true)
    expect(applyCommand(w, { type: 'observe', player: 'alice', id: 'j1', structureId: 'scope1', request }).ok).toBe(false) // id taken
    expect(applyCommand(w, { type: 'observe', player: 'bob', id: 'j2', structureId: 'scope1', request }).ok).toBe(false) // not bob's
  })

  it('refuses targets below the horizon and bad requests', () => {
    const w = newWorld()
    telescope(w)
    const z = zenith(w)
    const nadir = { ra: (z.ra + 180) % 360, dec: -z.dec }
    const science = (ra: number, dec: number, exposure = 10) =>
      applyCommand(w, { type: 'observe', player: 'alice', id: `j${ra}${dec}${exposure}`, structureId: 'scope1',
        request: { frame: 'science', exposure, ra, dec, rotation: 0 } })
    expect(science(nadir.ra, nadir.dec)).toEqual({ ok: false, error: 'target below the horizon' })
    expect(science(z.ra, 95).ok).toBe(false)
    expect(science(z.ra, z.dec, -1).ok).toBe(false)
  })

  it('records campaign steps and knowledge once', () => {
    const w = newWorld()
    stepWorld(w, {}, [
      { type: 'complete-step', player: 'alice', campaignId: 'first-light', stepId: 'find' },
      { type: 'complete-step', player: 'alice', campaignId: 'first-light', stepId: 'find' },
      { type: 'learn', player: 'alice', knowledgeId: 'first-light' },
    ])
    expect(w.progress.alice['first-light']).toEqual(['find'])
    expect(w.knowledge.alice).toEqual(['first-light'])
  })
})

describe('the jetpack on the ground', () => {
  const act = (w: WorldState, c: Parameters<typeof applyCommand>[1]) => applyCommand(w, c)
  const cut = () => { const b = factoryBoard(); return { ...b, wires: b.wires.slice(1) } }

  it('goes down in front of you, is worked on within reach, and comes along again', () => {
    const w = newWorld()
    stepWorld(w)
    expect(act(w, { type: 'rewire', player: 'alice', board: cut() }).ok).toBe(false) // on your back
    expect(act(w, { type: 'take-pack', player: 'alice' }).ok).toBe(false)
    expect(act(w, { type: 'drop-pack', player: 'alice' }).ok).toBe(true)
    expect(act(w, { type: 'drop-pack', player: 'alice' }).ok).toBe(false)
    const down = new Vector3(...w.packs.alice.down!.p)
    expect(down.length()).toBeCloseTo(body.terrain.surfacePoint(down.x, down.y, down.z).length(), 6)
    expect(act(w, { type: 'rewire', player: 'alice', board: cut() }).ok).toBe(true)
    expect(w.packs.alice.board.wires).toHaveLength(8)
    expect(act(w, { type: 'rewire', player: 'alice', board: { parts: 'none' } as never }).ok).toBe(false)
    expect(w.packs.alice.board.wires).toHaveLength(8)
    // Kneeling, the keys move its sticks and not you; from the far side of the hill they do neither.
    const was = toBodyFixed(body, worldTime(w), load(w.players.alice.pos))
    for (let i = 0; i < 60; i++) stepWorld(w, { alice: { heading: w.players.alice.heading, right: 1, hold: true } })
    expect(w.packs.alice.push.across).toBeGreaterThan(0.9)
    expect(toBodyFixed(body, worldTime(w), load(w.players.alice.pos)).distanceTo(was)).toBeLessThan(0.1)
    // The way of the pack stays the same through a save.
    expect(deserializeWorld(serializeWorld(w)).packs).toEqual(w.packs)
    for (let i = 0; i < 240; i++) stepWorld(w, { alice: { heading: w.players.alice.heading, forward: -1 } })
    expect(act(w, { type: 'take-pack', player: 'alice' })).toEqual({ ok: false, error: 'too far away' })
    for (let i = 0; i < 280; i++) stepWorld(w, { alice: { heading: w.players.alice.heading, forward: 1 } })
    expect(act(w, { type: 'take-pack', player: 'alice' }).ok).toBe(true)
    expect(w.packs.alice.down).toBeUndefined()
  })

  it('cannot be taken off in flight, and whoever cannot come down is set down', () => {
    const w = newWorld()
    expect(act(w, { type: 'rescue', player: 'alice' }).ok).toBe(false)
    for (let i = 0; i < 360; i++) stepWorld(w, { alice: { jet: true } })
    expect(w.players.alice.grounded).toBe(false)
    expect(act(w, { type: 'drop-pack', player: 'alice' }).ok).toBe(false)
    const above = toBodyFixed(body, worldTime(w), load(w.players.alice.pos)).normalize()
    expect(act(w, { type: 'rescue', player: 'alice' }).ok).toBe(true)
    for (let i = 0; i < 120; i++) stepWorld(w)
    const p = toBodyFixed(body, worldTime(w), load(w.players.alice.pos))
    expect(w.players.alice.grounded).toBe(true)
    expect(p.length() - body.terrain.surfacePoint(p.x, p.y, p.z).length()).toBeLessThan(3)
    expect(p.normalize().angleTo(above)).toBeLessThan(1e-3)
  })

  it('a save from before jetpacks had boards gets one, as it left the factory', () => {
    const w = newWorld(), { packs, ...old } = JSON.parse(serializeWorld(w))
    expect(Object.keys(packs)).toEqual(['alice', 'bob'])
    const now = deserializeWorld(JSON.stringify({ ...old, schema: 9 }))
    expect(now.schema).toBe(WORLD_SCHEMA)
    expect(now.packs.bob.board).toEqual(factoryBoard())
    expect(now.packs.bob.down).toBeUndefined()
  })

  it('a save from before there were tiles keeps its boards, and gets a sheet for each', () => {
    const w = newWorld(), { things, ...old } = JSON.parse(serializeWorld(w))
    expect(things).toEqual({})
    for (const p of Object.values(old.packs) as Record<string, unknown>[]) { delete p.tiles; delete p.owed; delete p.sent }
    old.packs.bob.board.wires.pop()
    const now = deserializeWorld(JSON.stringify({ ...old, schema: 10 }))
    expect(now.schema).toBe(WORLD_SCHEMA)
    expect(now.packs.bob.board).toEqual(old.packs.bob.board)
    expect(now.packs.bob.tiles).toEqual(newTiles())
    expect(now.things).toEqual({})
  })
})
