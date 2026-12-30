import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { corotatingVelocity, toBodyFixed, toInertial } from './body'
import { newTestWorld } from './home'
import { ICE_BLOCK, toFixed, toLocal } from './observatory'
import { NEAR_GROUND, PULSE, packPosition } from './pack'
import { PACK_RADIUS } from './lone-pack'
import { SIM_DT, type PlayerInput } from './player'
import { BEAT, BLANK, SHEETS, put, wire, type Cell } from './tiles'
import { load, store } from './vec'
import { bodyOf, deserializeWorld, nearPack, serializeWorld, stepWorld, worldTime, type Command, type WorldState } from './world'

const ME = 'me'
const step = (w: WorldState, seconds: number, input: Partial<PlayerInput> = {}) => { for (let i = 0; i < seconds / SIM_DT; i++) stepWorld(w, { [ME]: input }) }
const say = (w: WorldState, c: Command) => stepWorld(w, {}, [c])[0]

/** Put you on top of a block, behind its shaft and `aside` of it, looking along z over it; the jetpack down in front of you. */
function onTop(id: string, aside = 0): WorldState {
  const w = newTestWorld(ME), b = w.structures[id].building!, me = w.players[ME], body = bodyOf(w, me.bodyId)
  const pos = toInertial(body, worldTime(w), toFixed(b, [aside, ICE_BLOCK.height + 1, -3.6]))
  me.pos = store(pos, [0, 0, 0]); me.vel = store(corotatingVelocity(body, pos), [0, 0, 0]); me.grounded = true
  me.heading = store(toInertial(body, worldTime(w), new Vector3(...b.z)), [0, 0, 0])
  step(w, 0.5)
  expect(say(w, { type: 'drop-pack', player: ME })).toEqual({ ok: true })
  return w
}
const local = (w: WorldState, id: string, p: Vector3) => toLocal(w.structures[id].building!, p)
const packAt = (w: WorldState, id: string) => local(w, id, toBodyFixed(bodyOf(w, 'home'), worldTime(w), packPosition(w.packs[ME], bodyOf(w, 'home'), worldTime(w))!))

/**
 * Gated wires from the clock, one row of the sheet each. The gates stand at
 * their far ends: what has passed a gate still comes, and each pulse on its
 * way there is another metre.
 */
const rules = (...rows: [row: number, gates: string][]) => rows.reduce((p, [row, gates]) => {
  p = wire(p, [4, 9], [4, row] as Cell, [35, row])
  ;[...gates].forEach((g, i) => { p = put(p, [31 + 2 * i, row], g) })
  return p
}, wire(BLANK, [0, 9], [4, 9]))

/** Ahead over the ground until there is none; down until there is; close the claw; and up, between the walls, with what it holds. */
const DOWN_AND_UP = rules([3, 'hG'], [15, 'hg'], [18, 'G'], [0, 'HW'])
/** The same, and on along the side room; back and up at once, for the roof holds it down until it is under the shaft. */
const ROUND_THE_CORNER = rules([3, 'hG'], [15, 'hg'], [18, 'G'], [0, 'H'], [6, 'H'])

const send = (w: WorldState, plan: string) => {
  expect(say(w, { type: 'lay-tiles', player: ME, plan })).toEqual({ ok: true })
  expect(say(w, { type: 'send-pack', player: ME })).toEqual({ ok: true })
}

describe('a jetpack on its own', () => {
  it('goes a metre for a pulse', () => {
    const w = onTop('shaft')
    send(w, SHEETS.hop.plan)
    const from = packAt(w, 'shaft')
    // The pulse has 36 cells to go, a beat each.
    step(w, 36 * BEAT * SIM_DT + 0.8)
    const up = packAt(w, 'shaft').y - from.y
    // The factory's board lets it sink a little under its own weight.
    expect(up).toBeGreaterThan(0.75 * PULSE.metres)
    expect(up).toBeLessThan(1.1 * PULSE.metres)
  })

  it('fetches the chip from the foot of the shaft, by four rules', () => {
    const w = onTop('shaft', 0.3), chip = w.things['shaft-chip']
    send(w, DOWN_AND_UP)
    let deepest = Infinity
    for (let s = 0; s < 60 && !(w.packs[ME].holds && packAt(w, 'shaft').y > ICE_BLOCK.height); s += 0.25) { step(w, 0.25); deepest = Math.min(deepest, packAt(w, 'shaft').y) }
    expect(deepest).toBeLessThan(PACK_RADIUS + NEAR_GROUND)
    expect(w.packs[ME].holds).toBe(chip.id)
    // Up here there are no walls, and it waits.
    step(w, 6)
    // A step or two nearer, and it is in reach.
    step(w, 0.3, { forward: 1, heading: w.players[ME].heading }); step(w, 1)
    expect(nearPack(w, ME)).toBe(true)
    expect(say(w, { type: 'take-pack', player: ME })).toEqual({ ok: true })
    expect(chip.owner).toBe(ME)
    expect(w.packs[ME].out).toBeUndefined()
  })

  it('fetches the one round the corner, with one more', () => {
    const w = onTop('corner'), chip = w.things['corner-chip']
    send(w, ROUND_THE_CORNER)
    let reached = false
    for (let s = 0; s < 90 && !reached; s += 0.25) { step(w, 0.25); reached = !!w.packs[ME].holds && nearPack(w, ME) }
    expect(reached).toBe(true)
    say(w, { type: 'take-pack', player: ME })
    expect(chip.owner).toBe(ME)
  })

  it('comes back when called, without what it held, its tiles as they were', () => {
    const w = onTop('shaft'), from = { ...w.packs[ME].down! }
    expect(say(w, { type: 'return-pack', player: ME }).ok).toBe(false)
    send(w, DOWN_AND_UP)
    for (let s = 0; s < 60 && !w.packs[ME].holds; s += 0.25) step(w, 0.25)
    expect(say(w, { type: 'return-pack', player: ME })).toEqual({ ok: true })
    expect(w.packs[ME].down).toEqual(from)
    expect(w.packs[ME].holds).toBeUndefined()
    expect(w.things['shaft-chip'].owner).toBeUndefined()
    expect(w.packs[ME].tiles.plan).toBe(DOWN_AND_UP)
    expect(w.packs[ME].sent).toBe(1)
  })

  it('is saved in mid-flight, and flies on the same', () => {
    const w = onTop('shaft')
    send(w, DOWN_AND_UP)
    step(w, 5)
    const copy = deserializeWorld(serializeWorld(w))
    step(w, 5); step(copy, 5)
    expect(copy).toEqual(w)
  })

  it('does not stand on nothing', () => {
    const w = onTop('shaft'), me = w.players[ME], body = bodyOf(w, 'home')
    say(w, { type: 'take-pack', player: ME })
    // From nearer, where it would stand is the shaft.
    const pos = toInertial(body, worldTime(w), toFixed(w.structures.shaft.building!, [0, ICE_BLOCK.height + 1, -1.9]))
    me.pos = store(pos, [0, 0, 0]); me.vel = store(corotatingVelocity(body, pos), [0, 0, 0])
    expect(say(w, { type: 'drop-pack', player: ME }).ok).toBe(false)
  })
})

describe('a shaft', () => {
  it('is too narrow for you', () => {
    const w = newTestWorld(ME), me = w.players[ME], body = bodyOf(w, 'home'), b = w.structures.shaft.building!
    const pos = toInertial(body, worldTime(w), toFixed(b, [0.1, ICE_BLOCK.height + 1.5, 0]))
    me.pos = store(pos, [0, 0, 0]); me.vel = store(corotatingVelocity(body, pos), [0, 0, 0]); me.grounded = false
    step(w, 20)
    expect(local(w, 'shaft', toBodyFixed(body, worldTime(w), load(me.pos))).y).toBeGreaterThan(ICE_BLOCK.height + 0.5)
    expect(me.grounded).toBe(true)
  })
})

describe('tiles on your back', () => {
  it('lift you off when you touch TAP, once the wrist switch is on', () => {
    const w = newTestWorld(ME)
    w.packs[ME].tiles.plan = SHEETS.later.plan
    const body = bodyOf(w, 'home'), height = () => load(w.players[ME].pos).length()
    expect(say(w, { type: 'touch-pad', player: ME, pad: 'tap' }).ok).toBe(false)
    step(w, 1, { wrist: true })
    const h = height()
    stepWorld(w, { [ME]: { wrist: true } }, [{ type: 'touch-pad', player: ME, pad: 'tap' }])
    let most = 0
    for (let s = 0; s < 8; s += 0.1) { step(w, 0.1, { wrist: true }); most = Math.max(most, height() - h) }
    expect(body.id).toBe('home')
    expect(most).toBeGreaterThan(0.6)
  })
})
