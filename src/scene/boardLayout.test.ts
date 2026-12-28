import { describe, expect, it } from 'vitest'
import { COLS, PARTS, ROWS, cleanBoard, factoryBoard, type Board } from '../sim/circuit'
import { KNOB, METER, PLATE, RESET, SPARES, TILE, addPart, cableOf, freeInput, inputAt, move, nextAxis, outputAt, pick, plug, slotAt, spareAt, takeOff, turn, unplug } from './boardLayout'

describe('the board under your hands', () => {
  it('has room for everything: nothing overlaps, nothing hangs over the edge', () => {
    const boxes = [
      ...Array.from({ length: COLS * ROWS }, (_, i) => slotAt(i % COLS, Math.floor(i / COLS))), ...SPARES.map((_, i) => spareAt(i)),
    ].map(([x, y]) => ({ x, y, w: TILE.width, h: TILE.height }))
    boxes.push({ x: METER.x, y: METER.y, w: METER.width, h: METER.height }, { x: RESET.x, y: RESET.y, w: 2 * RESET.r, h: 2 * RESET.r })
    boxes.forEach((a, i) => {
      expect(Math.abs(a.x) + a.w / 2).toBeLessThan(PLATE.width / 2)
      expect(Math.abs(a.y) + a.h / 2).toBeLessThan(PLATE.height / 2)
      for (const b of boxes.slice(0, i)) expect(Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1e-9 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 1e-9).toBe(false)
    })
    expect(new Set(SPARES).size).toBe(Object.keys(PARTS).length)
  })
  it('finds what you point at', () => {
    const b = factoryBoard(), diff = b.parts.find(p => p.id === 'diff-ahead')!
    expect(pick(b, ...outputAt(diff))).toEqual({ kind: 'output', part: diff })
    expect(pick(b, ...inputAt(diff, 1))).toEqual({ kind: 'input', part: diff, port: 1 })
    const [x, y] = slotAt(diff.col, diff.row)
    expect(pick(b, x + KNOB.x, y + KNOB.y)).toEqual({ kind: 'knob', part: diff })
    expect(pick(b, x - 0.012, y + 0.018)).toEqual({ kind: 'part', part: diff })
    expect(pick(b, ...slotAt(6, 5))).toEqual({ kind: 'slot', col: 6, row: 5 })
    expect(pick(b, ...spareAt(3))).toEqual({ kind: 'spare', spare: SPARES[3] })
    expect(pick(b, RESET.x, RESET.y)).toEqual({ kind: 'reset' })
    // Every cable of the factory's can be taken hold of somewhere.
    for (const wire of b.wires) expect(cableOf(b, wire)!.some(([u, v]) => { const h = pick(b, u, v); return h?.kind === 'wire' && h.wire === wire })).toBe(true)
  })
  it('whatever you do to it leaves a board that runs', () => {
    let b: Board = factoryBoard()
    const cut = b.wires[1]
    const steps: ((b: Board) => Board)[] = [
      q => unplug(q, cut), q => plug(plug(q, cut), cut), q => turn(q, 'diff-up', 1), q => turn(q, 'diff-up', 99), q => addPart(q, 'store', 3, 0), q => addPart(q, 'store', 3, 1),
      q => plug(q, { from: 'diff-up', to: 'store1', port: 0 }), q => move(q, 'store1', 6, 5), q => nextAxis(q, 'jet-up'), q => takeOff(q, 'diff-up'), ...SPARES.map((k, i) => (q: Board) => addPart(q, k, 5, i)).slice(0, 5),
    ]
    for (const f of steps) { b = f(b); expect(cleanBoard(b)).toEqual(b) }
    expect(b.wires.filter(w => w.from === 'diff-up' || w.to === 'diff-up')).toEqual([])
    expect(b.parts.find(p => p.id === 'jet-up')!.axis).toBe('ahead')
    const f = factoryBoard()
    expect(freeInput(unplug(f, f.wires[1]), f.parts.find(p => p.id === 'diff-ahead')!)).toBe(1)
  })
})
