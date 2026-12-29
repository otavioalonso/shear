import { describe, expect, it } from 'vitest'
import { BEAT, BLANK, CLOCK, GATES, ORDERS, PADS, SHEETS, TILE_COLS, TILE_ROWS, cleanPlan, lay, newTiles, oneWay, put, run, stepTiles, touch, wire, type Feel, type Order, type Pad } from './tiles'

const FREE: Feel = { ground: false, wall: false, holding: false }
const R = TILE_COLS - 1
/** Beats at which each order was given. */
function play(plan: string, beats: number, touches: Record<number, Pad> = {}, feel: (beat: number) => Feel = () => FREE) {
  const tiles = newTiles(plan), log: Partial<Record<Order, number[]>> = {}
  run(tiles, true)
  for (let b = 0; b < beats; b++) {
    if (touches[b]) touch(tiles, touches[b])
    for (let k = 0; k < BEAT; k++) for (const o of stepTiles(tiles, () => feel(b))) (log[o] ??= []).push(b)
  }
  return { log, tiles }
}

describe('tiles', () => {
  it('carries a pulse one cell a beat, and gives one order for it', () => {
    expect(play(wire(BLANK, [0, PADS.start], [R, ORDERS.ahead]), 100).log).toEqual({ ahead: [TILE_COLS - 1] })
  })

  it('keeps the rules of Wireworld: one or two heads light copper, three do not', () => {
    // Pulses from both sides meet and cancel; the one-way piece passes them in its own direction only.
    const line = wire(BLANK, [0, 3], [R, 3])
    expect(play(oneWay(line, [15, 3], true), 80).log.ahead).toHaveLength(1)
    expect(play(oneWay(line, [15, 3], false), 80).log.ahead).toBeUndefined()
  })

  it('goes round a ring for ever, giving an order each time', () => {
    const { up, ahead } = play(SHEETS.round.plan, 400, { 1: 'tap' }).log
    expect(up).toBeUndefined()
    expect(ahead!.length).toBeGreaterThan(8)
    expect(new Set(ahead!.slice(1).map((b, i) => b - ahead![i])).size).toBe(1)
  })

  it('brings pulses later through longer wires', () => {
    const { up, ahead, down } = play(SHEETS.later.plan, 300, { 1: 'tap' }).log
    expect([up?.length, ahead?.length, down?.length]).toEqual([1, 1, 1])
    expect(up![0]).toBeLessThan(ahead![0])
    expect(ahead![0]).toBeLessThan(down![0])
  })

  it('beats time on the clock pad', () => {
    const { back: ahead } = play(wire(BLANK, [0, PADS.clock], [3, 9], [6, 6], [R, 6]), 200).log
    expect(ahead!.length).toBeGreaterThan(8)
    ahead!.slice(1).forEach((b, i) => expect(b - ahead![i]).toBe(CLOCK))
  })

  it('opens each gate for what it feels, and only then', () => {
    for (const [letter, gate] of Object.entries(GATES)) {
      const plan = put(wire(BLANK, [0, PADS.clock], [R, 9]), [20, 9], letter)
      const when = (on: boolean) => play(plan, 120, {}, () => ({ ...FREE, [gate.feels]: on })).log.left?.length ?? 0
      expect(when(gate.when), letter).toBeGreaterThan(4)
      expect(when(!gate.when), letter).toBe(0)
    }
  })

  it('takes no plan that is none, and keeps the pads', () => {
    expect(cleanPlan('nonsense')).toBeNull()
    expect(cleanPlan(BLANK.replace('.', 'x'))).toBeNull()
    expect(cleanPlan(null)).toBeNull()
    expect(cleanPlan('.'.repeat(TILE_COLS * TILE_ROWS))).toBe(BLANK)
    expect([...BLANK].filter(c => c === '#')).toHaveLength(10)
    expect(put(BLANK, [0, PADS.tap], '.')).toBe(BLANK)
  })

  it('stops without a trace, and goes on when a plan is changed under it', () => {
    const { tiles } = play(SHEETS.round.plan, 60, { 1: 'tap' })
    expect(tiles.live).toMatch(/1/)
    lay(tiles, put(tiles.plan, [30, 6], '.'))
    expect(tiles.live).toMatch(/1/)
    run(tiles, false)
    expect(tiles.live).not.toMatch(/[12]/)
    expect(stepTiles(tiles, () => FREE)).toEqual([])
  })
})
